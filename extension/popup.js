const BACKEND_URL = "http://127.0.0.1:8000";

let currentDetectedUsername = null;
let currentTabId = null;

document.addEventListener("DOMContentLoaded", async () => {
  await checkBackendStatus();
  await detectActiveTabProfile();
  await loadMuseSettings();
  setupEventListeners();
});

// Sincronizar com a Muse: opt-in, token so em chrome.storage.local.
// O sync usa a lista de seguidores JA coletada nesta sincronizacao e
// envia para data/muse_snapshot.json no GitHub. Nunca envia lista vazia:
// no modo "Quem Segue" nao ha seguidores, entao o sync e pulado para
// nao apagar o snapshot anterior (e nao gerar falsos unfollows).
async function loadMuseSettings() {
  try {
    const settings = await getMuseSettings();
    document.getElementById("muse-enabled").checked = !!settings.enabled;
    document.getElementById("muse-token").value = settings.githubToken || "";
  } catch (e) {
    // storage indisponivel: sync fica desativado.
  }
}

async function saveMuseSettingsFromForm() {
  try {
    await saveMuseSettings({
      enabled: document.getElementById("muse-enabled").checked,
      githubToken: document.getElementById("muse-token").value.trim(),
      repo: MUSE_GITHUB_REPO,
    });
  } catch (e) {
    // Ignorar: o sync so nao sera ativado.
  }
}

async function syncWithMuse(extractedData, targetMode) {
  const statusEl = document.getElementById("muse-status");
  const setStatus = (text) => { if (statusEl) statusEl.innerText = text; };
  let settings;
  try {
    settings = await getMuseSettings();
  } catch (e) {
    return;
  }
  if (!settings.enabled) {
    setStatus("Sync com a Muse desativado. Ative a caixa acima para receber unfollows no chat.");
    return;
  }
  if (targetMode === "following") {
    setStatus("Sync com a Muse pulado: o modo 'Quem Segue' nao traz seguidores. Use Completo ou Seguidores.");
    return;
  }
  const followers = extractedData?.followers || [];
  const expected = extractedData?.followers_count || 0;
  if (followers.length === 0) {
    setStatus("Sync com a Muse pulado: nenhuma lista de seguidores para enviar (lista vazia nao sobrescreve o snapshot anterior).");
    return;
  }
  if (expected > 10 && followers.length === 0) {
    setStatus("Sync com a Muse pulado: lista de seguidores veio vazia.");
    return;
  }
  setStatus("Enviando snapshot para a Muse (GitHub)...");
  try {
    const snapshot = buildMuseSnapshot(
      extractedData.profile?.username || currentDetectedUsername,
      followers,
      expected || followers.length
    );
    const result = await pushMuseSnapshotToGitHub(snapshot, settings.githubToken, settings.repo);
    setStatus(`Muse sincronizada: ${snapshot.count} seguidores enviados. A Muse avisa no chat quem sumir.`);
    console.log("[InSnitch] Muse sync OK:", result.url);
  } catch (err) {
    setStatus(`Muse: falha no envio — ${err.message}`);
  }
}

// 1. Check if local FastAPI backend is running
async function checkBackendStatus() {
  const badge = document.getElementById("backend-status");
  const text = document.getElementById("backend-status-text");

  try {
    const res = await fetch(`${BACKEND_URL}/api/profiles`, { method: "GET" });
    if (res.ok) {
      badge.className = "status-badge online";
      text.innerText = "Dashboard Online";
      return true;
    }
  } catch (e) {
    // Backend offline
  }

  badge.className = "status-badge offline";
  text.innerText = "Dashboard Offline";
  return false;
}

// 2. Detect profile in active tab
async function detectActiveTabProfile() {
  const usernameEl = document.getElementById("detected-username");
  const hintEl = document.getElementById("tab-hint");
  const btnSync = document.getElementById("btn-sync");

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) {
    usernameEl.innerText = "Nenhuma aba ativa";
    return;
  }

  currentTabId = tab.id;

  if (!tab.url.includes("instagram.com")) {
    usernameEl.innerText = "Instagram não aberto";
    hintEl.innerText = "Abra uma aba no instagram.com para sincronizar.";
    btnSync.disabled = true;
    return;
  }

  // Extract username from URL
  try {
    const url = new URL(tab.url);
    const pathParts = url.pathname.split("/").filter(Boolean);
    const reserved = ["explore", "direct", "reels", "stories", "accounts", "p", "reel", "tv"];

    if (pathParts.length > 0 && !reserved.includes(pathParts[0].toLowerCase())) {
      currentDetectedUsername = pathParts[0].toLowerCase();
      usernameEl.innerText = `@${currentDetectedUsername}`;
      hintEl.innerText = "Pronto para sincronizar seguidores e seguindo.";
      btnSync.disabled = false;
    } else {
      usernameEl.innerText = "Feed / Página Inicial";
      hintEl.innerText = "Navegue até a página de um perfil para sincronizar.";
      btnSync.disabled = true;
    }
  } catch (e) {
    usernameEl.innerText = "Erro na leitura";
  }
}

// 3. Listen for background status updates
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "UPDATE_STATUS") {
    const progressText = document.getElementById("progress-text");
    if (progressText) progressText.innerText = msg.message;
  }
});

// 4. Setup Buttons and Extraction
function setupEventListeners() {
  const btnSync = document.getElementById("btn-sync");
  const btnOpenDashboard = document.getElementById("btn-open-dashboard");
  const targetButtons = document.querySelectorAll(".target-btn");

  // Load saved mode or default to 'both'
  let currentTargetMode = localStorage.getItem("insnitch_target_mode") || "both";
  targetButtons.forEach(btn => {
    if (btn.dataset.mode === currentTargetMode) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }

    btn.addEventListener("click", () => {
      targetButtons.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentTargetMode = btn.dataset.mode;
      localStorage.setItem("insnitch_target_mode", currentTargetMode);
    });
  });

  document.getElementById("muse-enabled").addEventListener("change", saveMuseSettingsFromForm);
  document.getElementById("muse-token").addEventListener("change", saveMuseSettingsFromForm);

  btnSync.addEventListener("click", async () => {
    if (!currentDetectedUsername || !currentTabId) return;

    const progressBox = document.getElementById("progress-box");
    const progressText = document.getElementById("progress-text");
    const resultCard = document.getElementById("result-card");
    const errorBox = document.getElementById("error-box");
    const errorText = document.getElementById("error-text");

    progressBox.classList.remove("hidden");
    resultCard.classList.add("hidden");
    errorBox.classList.add("hidden");
    btnSync.disabled = true;
    if (currentTargetMode === "following") {
      progressText.innerText = "Iniciando coleta de quem o perfil segue (Seguindo)...";
    } else if (currentTargetMode === "followers") {
      progressText.innerText = "Iniciando coleta de seguidores...";
    } else {
      progressText.innerText = "Iniciando coleta completa...";
    }

    try {
      chrome.tabs.sendMessage(
        currentTabId,
        { 
          action: "EXTRACT_ALL_DATA", 
          username: currentDetectedUsername,
          targetMode: currentTargetMode
        },
        async (response) => {
          if (chrome.runtime.lastError) {
            progressBox.classList.add("hidden");
            errorBox.classList.remove("hidden");
            errorText.innerText = "Recarregue a página do Instagram (F5) e tente novamente.";
            btnSync.disabled = false;
            return;
          }

          if (!response || !response.success) {
            progressBox.classList.add("hidden");
            errorBox.classList.remove("hidden");
            errorText.innerText = response?.error || "Erro durante a extração dos dados.";
            btnSync.disabled = false;
            return;
          }

          progressText.innerText = "Gravando no InSnitch Dashboard...";

          // Send extracted data to local backend
          try {
            const payload = {
              ...response.data,
              target_mode: currentTargetMode
            };

            const backendRes = await fetch(`${BACKEND_URL}/api/extension/import`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload)
            });

            if (!backendRes.ok) {
              const errData = await backendRes.json();
              throw new Error(errData.detail || "Falha ao gravar no dashboard.");
            }

            const importResult = await backendRes.json();
            const counts = importResult.diff?.counts || {};

            // Show Result
            progressBox.classList.add("hidden");
            resultCard.classList.remove("hidden");

            document.getElementById("res-new").innerText = `+${counts.new_followers_count || 0}`;
            document.getElementById("res-lost").innerText = `-${counts.lost_followers_count || 0}`;
            document.getElementById("res-following").innerText = `+${counts.new_following_count || 0}`;
            document.getElementById("res-not-following").innerText = (counts.not_following_back_count || 0).toLocaleString();

            // Sync com a Muse (opt-in): nao bloqueia o resultado local.
            // Se o backend estiver offline, o erro acima ja tratou; aqui
            // so enviamos o snapshot quando a importacao deu certo.
            await syncWithMuse(response.data, currentTargetMode);
            btnSync.disabled = false;

          } catch (backendErr) {
            // O dashboard local falhou, mas a lista ja foi coletada: o
            // sync com a Muse (via GitHub) nao depende do backend, entao
            // tenta mesmo assim antes de mostrar o erro local.
            await syncWithMuse(response.data, currentTargetMode);
            progressBox.classList.add("hidden");
            errorBox.classList.remove("hidden");
            errorText.innerText = `Erro no Dashboard: ${backendErr.message}. Verifique se 'python run.py' está rodando.`;
            btnSync.disabled = false;
          }
        }
      );
    } catch (err) {
      progressBox.classList.add("hidden");
      errorBox.classList.remove("hidden");
      errorText.innerText = err.message;
      btnSync.disabled = false;
    }
  });

  btnOpenDashboard.addEventListener("click", () => {
    const targetUrl = currentDetectedUsername 
      ? `${BACKEND_URL}/?profile=${encodeURIComponent(currentDetectedUsername)}` 
      : BACKEND_URL;
    chrome.tabs.create({ url: targetUrl });
  });
}
