// InSnitch — Sincronizar com a Muse (assistente)
// A Muse roda na nuvem, nao alcanca localhost:8000 e nao tem webhook
// publico. A ponte e o GitHub: este modulo envia o snapshot completo
// de seguidores para data/muse_snapshot.json no repo LuizAppelt/InSnitch
// via GitHub Contents API. A Muse le esse arquivo nas varreduras das
// 09h e 19h, compara com o anterior e avisa no chat quem sumiu
// (unfollow / provavel bloqueio) com o link do perfil.
//
// O token e opcional e fica SO em chrome.storage.local (nunca e enviado
// ao dashboard, nunca e commitado, nunca aparece em logs). Crie um
// fine-grained Personal Access Token com acesso SOMENTE ao InSnitch e
// permissao "Contents: Read and write". Sem token, o sync fica
// desativado e o dashboard local continua funcionando normalmente.
//
// Formato do snapshot (o mesmo do backend, src/muse_snapshot.py):
// {"checked_at","account","source":"insnitch-extension","count",
//  "profile_follower_count","followers":[{"username","full_name","profile_url"}]}

const MUSE_GITHUB_REPO = "LuizAppelt/InSnitch";
const MUSE_SNAPSHOT_PATH = "data/muse_snapshot.json";
const MUSE_STORAGE_KEY = "insnitch_muse_settings";

function museProfileUrl(username) {
  return `https://www.instagram.com/${String(username || "").trim().toLowerCase()}/`;
}

// Dedup SOMENTE por username exato. `dixx.docaju` e `dixx_docaju` sao
// DUAS contas diferentes — nunca deduplicar por nome parecido.
function buildMuseSnapshot(account, followers, profileFollowerCount) {
  const seen = new Set();
  const normalized = [];
  for (const user of followers || []) {
    const username = String((user && user.username) || "").trim().toLowerCase();
    if (!username || seen.has(username)) continue;
    seen.add(username);
    const fullName = user && user.full_name ? String(user.full_name) : null;
    normalized.push({
      username,
      full_name: fullName || null,
      profile_url: museProfileUrl(username),
    });
  }
  normalized.sort((a, b) => a.username.localeCompare(b.username));
  return {
    checked_at: new Date().toISOString(),
    account: String(account || "").trim().toLowerCase().replace(/^@/, ""),
    source: "insnitch-extension",
    count: normalized.length,
    profile_follower_count:
      typeof profileFollowerCount === "number" ? profileFollowerCount : null,
    followers: normalized,
  };
}

function diffMuseSnapshots(previous, current) {
  const prev = new Map((previous?.followers || []).map((u) => [u.username, u]));
  const curr = new Map((current?.followers || []).map((u) => [u.username, u]));
  const lost = [...prev.keys()].filter((u) => !curr.has(u)).sort().map((u) => prev.get(u));
  const added = [...curr.keys()].filter((u) => !prev.has(u)).sort().map((u) => curr.get(u));
  return { is_baseline: !previous, lost_followers: lost, new_followers: added };
}

function getMuseSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get(MUSE_STORAGE_KEY, (data) => {
      resolve(data[MUSE_STORAGE_KEY] || { enabled: false, githubToken: "", repo: MUSE_GITHUB_REPO });
    });
  });
}

function saveMuseSettings(settings) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [MUSE_STORAGE_KEY]: settings }, resolve);
  });
}

// Envia (cria ou atualiza) data/muse_snapshot.json no GitHub.
// Precisa do SHA atual do arquivo; por isso faz GET antes do PUT.
async function pushMuseSnapshotToGitHub(snapshot, githubToken, repo) {
  if (!githubToken || !githubToken.trim()) {
    throw new Error("Falta o GitHub token. Ative 'Sincronizar com a Muse' e informe o token nas opcoes abaixo.");
  }
  const [owner, name] = String(repo || MUSE_GITHUB_REPO).split("/");
  const url = `https://api.github.com/repos/${owner}/${name}/contents/${MUSE_SNAPSHOT_PATH}`;
  const headers = {
    Authorization: `Bearer ${githubToken.trim()}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
  };

  const existing = await fetch(`${url}?ref=main`, { headers });
  let sha = null;
  if (existing.ok) {
    const data = await existing.json();
    sha = data.sha || null;
  } else if (existing.status !== 404) {
    throw new Error(`GitHub respondeu HTTP ${existing.status} ao ler o snapshot. Confira o token e a permissao Contents no repositorio.`);
  }

  const body = {
    message: `chore: atualizar snapshot de seguidores para a Muse (${snapshot.count} seguidores)`,
    // btoa nao aceita UTF-8 direto: codificar via encodeURIComponent.
    content: btoa(unescape(encodeURIComponent(JSON.stringify(snapshot, null, 2)))),
    branch: "main",
  };
  if (sha) body.sha = sha;

  const res = await fetch(url, { method: "PUT", headers, body: JSON.stringify(body) });
  if (res.status === 401 || res.status === 403) {
    throw new Error("GitHub recusou o token (HTTP " + res.status + "). Confira se o token esta valido, se nao expirou e se tem acesso ao InSnitch com Contents: Read and write.");
  }
  if (!res.ok) {
    throw new Error(`GitHub respondeu HTTP ${res.status} ao enviar o snapshot.`);
  }
  const data = await res.json();
  return {
    updated: true,
    url: (data.content && data.content.html_url) || `https://github.com/${owner}/${name}/blob/main/${MUSE_SNAPSHOT_PATH}`,
    path: MUSE_SNAPSHOT_PATH,
  };
}
