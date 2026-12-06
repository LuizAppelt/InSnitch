// InSnitch Content Script - Smart Multi-Route Cascade Collector
// Leitura COMPLETA de seguidores usando a sessao ja logada nesta aba:
// fetch DENTRO da pagina logada, com credentials: 'include' e o
// csrftoken do cookie. NUNCA navegar direto para o endpoint
// /api/v1/friendships/... (o Instagram responde "useragent mismatch"
// nesse caso) e NUNCA pedir senha. So leitura: nao segue, nao deixa
// de seguir e nao remove ninguem.
console.log("[InSnitch] Content script ativo na aba do Instagram.");

// Pausa entre paginas (evita bloqueio por taxa) e limite de seguranca.
const PAGE_DELAY_MS = 800;
const MAX_PAGES = 100; // 100 paginas x 50 = 5.000 usuarios
const MAX_USERS = 5000;
const AUTH_ERROR_MESSAGE =
  "O Instagram nao autorizou a leitura. Abra o instagram.com logado " +
  "como a conta certa nesta janela do Chrome, recarregue a pagina (F5) " +
  "e tente novamente. Se aparecer verificacao em duas etapas ou " +
  "checkpoint, conclua no Instagram primeiro. Nunca digite sua senha aqui.";

// Helper to get cookie by name in browser context
function getCookie(name) {
  const match = document.cookie.match(new RegExp('(^|;\\s*)(' + name + ')=([^;]*)'));
  return match ? decodeURIComponent(match[3]) : '';
}

function getCsrfToken() {
  const match = document.cookie.match(/(?:^|;\s*)(?:csrf_token|csrftoken)=([^;]+)/);
  if (match && match[1]) return decodeURIComponent(match[1]);

  try {
    const html = document.documentElement.innerHTML;
    const m = html.match(/"csrf_token":"([^"]+)"/) || 
              html.match(/csrf_token=([a-zA-Z0-9_-]+)/) ||
              html.match(/"token":"([a-zA-Z0-9_-]+)"/);
    if (m && m[1]) return m[1];
  } catch (e) {}

  return '';
}

// Extract current username from URL pathname
function getCurrentPageUsername() {
  const path = window.location.pathname.split('/').filter(Boolean);
  if (path.length === 0) return null;
  const reserved = ['explore', 'direct', 'reels', 'stories', 'accounts', 'p', 'reel', 'tv'];
  if (reserved.includes(path[0].toLowerCase())) return null;
  return path[0].toLowerCase();
}

// Check if the currently viewed profile belongs to the logged-in user
function checkIsOwnProfile(username) {
  // 1. Standard "Edit Profile" link on Instagram web
  if (document.querySelector('a[href*="/accounts/edit/"]')) {
    return true;
  }

  // 2. Buttons / links with Edit Profile text
  const headerEls = document.querySelectorAll('header a, header button');
  for (const el of headerEls) {
    const text = (el.innerText || "").toLowerCase().trim();
    if (text === "editar perfil" || text === "edit profile" || text === "compartilhar perfil" || text === "share profile") {
      return true;
    }
  }

  // 3. Clear indicator of third-party profile: Follow / Message buttons
  for (const el of headerEls) {
    const text = (el.innerText || "").toLowerCase().trim();
    if (text === "seguir" || text === "seguindo" || text === "follow" || text === "following" || text.includes("mensagem") || text.includes("message")) {
      return false;
    }
  }

  // 4. Sidebar / bottom navigation profile link
  try {
    const navProfileLink = document.querySelector('a[href^="/"][role="link"]:has(img), nav a[href^="/"]:has(img)');
    if (navProfileLink && username) {
      const navUser = (navProfileLink.getAttribute("href") || "").replace(/\//g, "").toLowerCase().trim();
      if (navUser && navUser === username.toLowerCase()) {
        return true;
      }
    }
  } catch (e) {}

  return false;
}

// Extract User ID from Main-World React Fiber tree & window stores
function extractIdFromMainWorld(username) {
  return new Promise((resolve) => {
    const eventId = "insnitch_id_" + Math.random().toString(36).substring(2);

    function onResponse(e) {
      if (e.detail && e.detail.eventId === eventId) {
        window.removeEventListener("insnitch_id_res", onResponse);
        resolve(e.detail.userId || null);
      }
    }

    window.addEventListener("insnitch_id_res", onResponse);

    setTimeout(() => {
      window.removeEventListener("insnitch_id_res", onResponse);
      resolve(null);
    }, 700);

    const script = document.createElement("script");
    script.textContent = `
      (function() {
        let foundId = null;
        try {
          // 1. Check window._sharedData
          const profileEntry = window._sharedData?.entry_data?.ProfilePage?.[0];
          if (profileEntry?.graphql?.user?.id) {
            foundId = String(profileEntry.graphql.user.id);
          }

          // 2. Check React Fiber on header, nav, or main elements
          if (!foundId) {
            const targets = [
              document.querySelector('header'),
              document.querySelector('main'),
              document.querySelector('header section'),
              document.querySelector('header button'),
              document.querySelector('header a')
            ].filter(Boolean);

            for (const el of targets) {
              const fiberKey = Object.keys(el).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
              if (!fiberKey) continue;

              let curr = el[fiberKey];
              let depth = 0;
              while (curr && depth < 50) {
                const p = curr.memoizedProps;
                if (p) {
                  if (p.user && (p.user.id || p.user.pk)) {
                    foundId = String(p.user.id || p.user.pk);
                    break;
                  }
                  if (p.userId) {
                    foundId = String(p.userId);
                    break;
                  }
                  if (p.profileId) {
                    foundId = String(p.profileId);
                    break;
                  }
                  if (p.analyticsContext?.target_user_id) {
                    foundId = String(p.analyticsContext.target_user_id);
                    break;
                  }
                }
                curr = curr.return;
                depth++;
              }
              if (foundId) break;
            }
          }
        } catch(err) {}

        window.dispatchEvent(new CustomEvent("insnitch_id_res", {
          detail: { eventId: "${eventId}", userId: foundId }
        }));
      })();
    `;
    (document.head || document.documentElement).appendChild(script);
    script.remove();
  });
}

// Multi-Tier Target User ID Resolver
async function resolveTargetUserId(username, isOwn) {
  const loggedInId = getCookie('ds_user_id');

  // If this is confirmed to be the user's own profile, return ds_user_id directly
  if (isOwn && loggedInId) {
    console.log(`[InSnitch] Conta própria confirmada. Usando ds_user_id: ${loggedInId}`);
    return { id: loggedInId, source: "cookie_ds_user_id" };
  }

  // Tier 1: Clean web_profile_info (Web & i.instagram.com endpoints)
  const webProfileUrls = [
    `/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
    `https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`
  ];

  for (const url of webProfileUrls) {
    try {
      console.log(`[InSnitch] [Tier 1] Testando web_profile_info: ${url}`);
      const res = await fetch(url, {
        headers: {
          'x-ig-app-id': '936619743392459',
          'Accept': '*/*'
        },
        credentials: 'include'
      });

      if (res.ok) {
        const data = await res.json();
        const u = data?.data?.user;
        if (u && u.id) {
          console.log(`[InSnitch] ✓ Sucesso via web_profile_info para @${username}: ID = ${u.id}`);
          return {
            id: String(u.id),
            full_name: u.full_name || "",
            biography: u.biography || "",
            profile_pic_url: u.profile_pic_url_hd || u.profile_pic_url || "",
            is_verified: !!u.is_verified,
            is_private: !!u.is_private,
            posts_count: u.edge_owner_to_timeline_media?.count || 0,
            followers_count: u.edge_followed_by?.count || 0,
            following_count: u.edge_follow?.count || 0,
            source: "web_profile_info"
          };
        }
      } else {
        console.warn(`[InSnitch] web_profile_info (${url}) respondeu HTTP ${res.status}`);
      }
    } catch (e) {
      console.warn(`[InSnitch] Falha em web_profile_info (${url}):`, e.message);
    }
  }

  // Tier 2: Topsearch Web Search API (Native web search used by Instagram autocomplete)
  try {
    const searchUrl = `/api/v1/web/search/topsearch/?context=blended&query=${encodeURIComponent(username)}`;
    console.log(`[InSnitch] [Tier 2] Testando Topsearch API: ${searchUrl}`);
    const searchRes = await fetch(searchUrl, {
      headers: {
        'x-ig-app-id': '936619743392459',
        'Accept': '*/*'
      },
      credentials: 'include'
    });

    if (searchRes.ok) {
      const searchData = await searchRes.json();
      const usersList = searchData.users || [];
      for (const item of usersList) {
        const u = item.user || item;
        if ((u.username || "").toLowerCase() === username.toLowerCase()) {
          const foundId = String(u.pk || u.pk_id || u.id || "");
          if (foundId) {
            console.log(`[InSnitch] ✓ Sucesso via Topsearch para @${username}: ID = ${foundId}`);
            return {
              id: foundId,
              full_name: u.full_name || "",
              profile_pic_url: u.profile_pic_url || "",
              is_verified: !!u.is_verified,
              is_private: !!u.is_private,
              source: "topsearch"
            };
          }
        }
      }
    } else {
      console.warn(`[InSnitch] Topsearch respondeu HTTP ${searchRes.status}`);
    }
  } catch (err) {
    console.warn("[InSnitch] Erro em Topsearch:", err.message);
  }

  // Tier 3: i.instagram.com Search API
  try {
    const iSearchUrl = `https://i.instagram.com/api/v1/users/search/?q=${encodeURIComponent(username)}`;
    console.log(`[InSnitch] [Tier 3] Testando i.instagram.com search: ${iSearchUrl}`);
    const iRes = await fetch(iSearchUrl, {
      headers: {
        'x-ig-app-id': '936619743392459',
        'Accept': '*/*'
      },
      credentials: 'include'
    });

    if (iRes.ok) {
      const iData = await iRes.json();
      const usersList = iData.users || [];
      for (const item of usersList) {
        const u = item.user || item;
        if ((u.username || "").toLowerCase() === username.toLowerCase()) {
          const foundId = String(u.pk || u.pk_id || u.id || "");
          if (foundId) {
            console.log(`[InSnitch] ✓ Sucesso via i.instagram.com search para @${username}: ID = ${foundId}`);
            return {
              id: foundId,
              full_name: u.full_name || "",
              profile_pic_url: u.profile_pic_url || "",
              is_verified: !!u.is_verified,
              is_private: !!u.is_private,
              source: "i_search"
            };
          }
        }
      }
    }
  } catch (e) {
    console.warn("[InSnitch] Erro em i.instagram.com search:", e.message);
  }

  // Tier 4: Main-World React Fiber Inspection
  try {
    console.log(`[InSnitch] [Tier 4] Testando extração via Main-World React Fiber...`);
    const mainWorldId = await extractIdFromMainWorld(username);
    if (mainWorldId && (!loggedInId || String(mainWorldId) !== String(loggedInId) || isOwn)) {
      console.log(`[InSnitch] ✓ Sucesso via Main-World React Fiber para @${username}: ID = ${mainWorldId}`);
      return { id: String(mainWorldId), source: "react_fiber" };
    }
  } catch (e) {
    console.warn("[InSnitch] Erro em Main-World React Fiber:", e.message);
  }

  // Tier 5: DOM Meta Tags & Scripts Regex
  try {
    console.log(`[InSnitch] [Tier 5] Testando Meta Tags e Scripts do DOM...`);
    // Meta tag: instapp:owner_user_id
    const metaOwner = document.querySelector('meta[property="instapp:owner_user_id"], meta[property*="owner_user_id"]');
    if (metaOwner && metaOwner.content) {
      const mId = String(metaOwner.content).trim();
      if (mId && (!loggedInId || mId !== String(loggedInId) || isOwn)) {
        console.log(`[InSnitch] ✓ Sucesso via Meta tag para @${username}: ID = ${mId}`);
        return { id: mId, source: "meta_tag" };
      }
    }

    // Scripts search
    for (const s of document.scripts) {
      const txt = s.textContent || "";
      if (!txt || !txt.includes(username)) continue;

      const m = txt.match(new RegExp(`"username"\\s*:\\s*"${username}"[\\s\\S]{0,300}?"(?:id|pk|user_id)"\\s*:\\s*"?(\\d+)"?`, 'i')) ||
                txt.match(new RegExp(`"(?:id|pk|user_id)"\\s*:\\s*"?(\\d+)"?[\\s\\S]{0,300}?"username"\\s*:\\s*"${username}"`, 'i')) ||
                txt.match(new RegExp(`"${username}"[\\s\\S]{0,200}?"id"\\s*:\\s*"(\\d+)"`, 'i'));

      if (m && m[1]) {
        const foundId = String(m[1]);
        if (!loggedInId || foundId !== String(loggedInId) || isOwn) {
          console.log(`[InSnitch] ✓ Sucesso via Script regex para @${username}: ID = ${foundId}`);
          return { id: foundId, source: "script_regex" };
        }
      }
    }

    // Generic props in HTML
    const html = document.documentElement.innerHTML;
    const genericMatches = html.match(/"props"\s*:\s*\{[^}]*"user_id"\s*:\s*"(\d+)"/i) ||
                           html.match(/"profile_id"\s*:\s*"(\d+)"/i);
    if (genericMatches && genericMatches[1]) {
      const gId = String(genericMatches[1]);
      if (!loggedInId || gId !== String(loggedInId) || isOwn) {
        console.log(`[InSnitch] ✓ Sucesso via Generic Props HTML para @${username}: ID = ${gId}`);
        return { id: gId, source: "html_props" };
      }
    }
  } catch (e) {
    console.warn("[InSnitch] Erro em Meta Tags / Scripts:", e.message);
  }

  // Tier 6: If confirmed own profile, use ds_user_id
  if (isOwn && loggedInId) {
    return { id: loggedInId, source: "cookie_ds_user_id" };
  }

  return null;
}

// Extract profile details and target user ID from internal APIs and DOM
async function extractProfileInfo(username) {
  const isOwn = checkIsOwnProfile(username);
  const resolved = await resolveTargetUserId(username, isOwn);

  const nameEl = document.querySelector('header section h2, header section h1');
  const bioEl = document.querySelector('header section h1 + div, header section .-vDIg');
  const avatarEl = document.querySelector('header img');

  let followersCount = resolved?.followers_count || 0;
  if (!followersCount) {
    try {
      const followersLink = document.querySelector('a[href$="/followers/"] span, a[href$="/followers/"] [title]');
      if (followersLink) {
        const title = followersLink.getAttribute("title") || followersLink.innerText;
        followersCount = parseInt(title.replace(/\D/g, ""), 10) || 0;
      }
    } catch (e) {}
  }

  let followingCount = resolved?.following_count || 0;
  if (!followingCount) {
    try {
      const followingLink = document.querySelector('a[href$="/following/"] span, a[href$="/following/"] [title]');
      if (followingLink) {
        const title = followingLink.getAttribute("title") || followingLink.innerText;
        followingCount = parseInt(title.replace(/\D/g, ""), 10) || 0;
      }
    } catch (e) {}
  }

  return {
    id: resolved?.id || null,
    username: username,
    full_name: resolved?.full_name || (nameEl ? nameEl.innerText.trim() : username),
    biography: resolved?.biography || (bioEl ? bioEl.innerText.trim() : ""),
    profile_pic_url: resolved?.profile_pic_url || (avatarEl ? avatarEl.src : ""),
    is_verified: resolved?.is_verified ?? !!document.querySelector('header [title="Verificado"]'),
    is_private: resolved?.is_private || false,
    posts_count: resolved?.posts_count || 0,
    followers_count: followersCount,
    following_count: followingCount,
    is_own_account: isOwn
  };
}

// Smart Multi-Route Cascade Fetcher for Single Page
async function fetchPageWithCascade(userId, type, maxId, headers) {
  const followerHashes = [
    "58712303d941c6855d4e888c5f0cd22f",
    "5a25c191486c0d78788373a41b392d44",
    "c76146de99bb02f6415203be841dd25a",
    "d54e0811ab46723cdd590bd265160295"
  ];
  const followingHashes = [
    "37479f2b8209594dde7ffb0d41ac5177",
    "d04b0a864b4b54b84c0d8294d7dda58d"
  ];

  const candidateHashes = type === "followers" ? followerHashes : followingHashes;

  const routes = [
    {
      name: "Rota 1 (REST Oficial com Superfície de Busca)",
      url: `/api/v1/friendships/${userId}/${type}/?count=50${type === 'followers' ? '&search_surface=follow_list_page' : ''}${maxId ? `&max_id=${encodeURIComponent(maxId)}` : ''}`,
      kind: "rest"
    },
    {
      name: "Rota 2 (REST Pura Direta)",
      url: `/api/v1/friendships/${userId}/${type}/?count=50${maxId ? `&max_id=${encodeURIComponent(maxId)}` : ''}`,
      kind: "rest"
    },
    {
      name: "Rota 3 (REST Nativa i.instagram.com)",
      url: `https://i.instagram.com/api/v1/friendships/${userId}/${type}/?count=50${maxId ? `&max_id=${encodeURIComponent(maxId)}` : ''}`,
      kind: "rest"
    }
  ];

  // Add GraphQL routes for each hash
  candidateHashes.forEach((hash, idx) => {
    routes.push({
      name: `Rota GraphQL ${idx + 1} (Hash: ${hash.substring(0, 6)}...)`,
      url: (() => {
        const varsObj = { id: userId, first: 50 };
        if (maxId) varsObj.after = maxId;
        return `/graphql/query/?query_hash=${hash}&variables=${encodeURIComponent(JSON.stringify(varsObj))}`;
      })(),
      kind: "graphql"
    });
  });

  let lastStatus = null;
  let lastError = null;

  for (const route of routes) {
    try {
      console.log(`[InSnitch] Testando ${route.name} para ${type}...`);
      // Sem header 'User-Agent': o navegador gerencia o dele e o fetch
      // proibe sobrescreve-lo. Os headers do Instagram vao em `headers`.
      const res = await fetch(route.url, {
        headers,
        credentials: 'include'
      });

      if (!res.ok) {
        lastStatus = res.status;
        console.warn(`[InSnitch] ${route.name} respondeu com HTTP ${res.status}`);
        // 401/403/checkpoint: sessao invalida. Nao adianta tentar as
        // outras rotas com a mesma sessao; avisar o usuario de uma vez.
        if (res.status === 401 || res.status === 403) {
          return { success: false, users: [], nextCursor: null, authError: true, status: res.status };
        }
        continue;
      }

      const text = await res.text();
      if (!text.startsWith("{")) {
        // HTML = pagina de login / checkpoint, nao JSON da API.
        lastError = "login-page";
        console.warn(`[InSnitch] ${route.name} retornou HTML em vez de JSON.`);
        continue;
      }

      const data = JSON.parse(text);
      // "useragent mismatch" so acontece quando se navega direto para o
      // endpoint; via fetch na pagina logada nao deve ocorrer. Se ocorrer,
      // nao tratar como lista vazia: registrar e tentar a proxima rota.
      if (data && (data.message === "useragent mismatch" || data.status === "fail")) {
        lastError = "useragent mismatch";
        console.warn(`[InSnitch] ${route.name} respondeu: useragent mismatch.`);
        continue;
      }
      let pageUsers = [];
      let nextCursor = null;

      if (route.kind === "rest") {
        pageUsers = data.users || [];
        nextCursor = data.next_max_id;
      } else if (route.kind === "graphql") {
        const edge = type === "followers" 
          ? (data?.data?.user?.edge_followed_by || data?.data?.edge_followed_by)
          : (data?.data?.user?.edge_follow || data?.data?.edge_follow);
        const edges = edge?.edges || [];
        pageUsers = edges.map(e => ({
          username: e.node?.username,
          full_name: e.node?.full_name || "",
          profile_pic_url: e.node?.profile_pic_url || "",
          is_verified: e.node?.is_verified || false
        }));
        nextCursor = edge?.page_info?.has_next_page ? edge?.page_info?.end_cursor : null;

        if (data.errors) {
          console.warn(`[InSnitch] ${route.name} erros:`, data.errors);
        }
      }

      if (pageUsers.length > 0) {
        console.log(`[InSnitch] ✓ ${route.name} respondeu com sucesso! (${pageUsers.length} usuários obtidos)`);
        return { success: true, users: pageUsers, nextCursor: nextCursor };
      } else {
        console.warn(`[InSnitch] ${route.name} respondeu 200 mas sem usuários.`);
      }
    } catch (err) {
      console.warn(`[InSnitch] Erro ao tentar ${route.name}:`, err);
    }
  }

  return { success: false, users: [], nextCursor: null, status: lastStatus, error: lastError };
}

// Fetch user list (followers or following) with multi-route cascade
async function fetchUserList(userId, type = "followers", onProgress) {
  const users = [];
  const seen = new Set();
  const seenCursors = new Set();
  let maxId = null;
  const csrf = getCsrfToken();

  const headers = {
    'x-ig-app-id': '936619743392459',
    'x-requested-with': 'XMLHttpRequest',
    'Accept': '*/*'
  };
  if (csrf) headers['x-csrftoken'] = csrf;

  console.log(`[InSnitch] Iniciando extração em cascata para ${type} (User ID: ${userId}, CSRF: ${csrf ? 'OK' : 'Ausente'})...`);

  // Ate MAX_PAGES paginas (5.000 usuarios). Para quando next_max_id
  // vier vazio/repetido ou a pagina nao trouxer usuario novo.
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await fetchPageWithCascade(userId, type, maxId, headers);

    if (result.authError) {
      throw new Error(AUTH_ERROR_MESSAGE);
    }
    if (!result.success || result.users.length === 0) {
      // Se a primeira pagina ja falhar com login/checkpoint, avisar em
      // vez de devolver uma lista vazia silenciosa.
      if (users.length === 0 && (result.error === "login-page" || result.status === 401 || result.status === 403)) {
        throw new Error(AUTH_ERROR_MESSAGE);
      }
      console.log(`[InSnitch] Fim da paginação de ${type}. Total consolidado: ${users.length}`);
      break;
    }

    let newOnPage = 0;
    for (const u of result.users) {
      // Dedup SOMENTE por username exato. `dixx.docaju` e `dixx_docaju`
      // sao DUAS contas diferentes — nunca deduplicar por nome parecido.
      const clean = (u.username || "").toLowerCase().trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      newOnPage++;

      users.push({
        username: u.username,
        full_name: u.full_name || "",
        profile_pic_url: u.profile_pic_url || "",
        is_verified: u.is_verified || false
      });
    }

    if (onProgress) {
      onProgress(type, users.length);
    }

    if (newOnPage === 0) {
      console.log(`[InSnitch] Página sem usuário novo em ${type}; parando.`);
      break;
    }
    if (users.length >= MAX_USERS) {
      console.log(`[InSnitch] Limite de ${MAX_USERS} usuários atingido em ${type}.`);
      break;
    }

    maxId = result.nextCursor;
    if (!maxId || seenCursors.has(maxId)) {
      break;
    }
    seenCursors.add(maxId);

    // Pausa entre páginas para não disparar bloqueio por taxa.
    await new Promise(r => setTimeout(r, PAGE_DELAY_MS));
  }

  return users;
}

// Listen for messages from the popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "GET_CURRENT_PROFILE") {
    const username = getCurrentPageUsername();
    const isOwnProfile = checkIsOwnProfile(username);

    let followersCount = 0;
    try {
      const followersLink = document.querySelector('a[href$="/followers/"] span, a[href$="/followers/"] [title]');
      if (followersLink) {
        const title = followersLink.getAttribute("title") || followersLink.innerText;
        followersCount = parseInt(title.replace(/\D/g, ""), 10) || 0;
      }
    } catch (e) {}

    sendResponse({ 
      username,
      isOwnProfile,
      followersCount
    });
    return true;
  }

  if (request.action === "EXTRACT_ALL_DATA") {
    (async () => {
      try {
        const username = request.username || getCurrentPageUsername();
        if (!username) {
          sendResponse({ success: false, error: "Nenhum perfil identificado na aba ativa." });
          return;
        }

        const isOwn = checkIsOwnProfile(username);
        const loggedInId = getCookie('ds_user_id');

        // 1. Extract Profile Info
        chrome.runtime.sendMessage({ action: "UPDATE_STATUS", message: "Obtendo dados do perfil..." });
        const profileInfo = await extractProfileInfo(username);
        let targetId = profileInfo.id;

        // Anti-Contamination Security Guard:
        // If it's a third-party profile, targetId MUST NOT match the logged-in user's ds_user_id
        if (!isOwn && loggedInId && String(targetId) === String(loggedInId)) {
          console.error(`[InSnitch] ALERTA DE SEGURANÇA: targetId (${targetId}) para @${username} colidiu com ds_user_id (${loggedInId}). Abortando.`);
          sendResponse({ 
            success: false, 
            error: `Erro de isolamento de conta: O Instagram identificou o ID da sua própria conta em vez de @${username}. Recarregue a página de @${username} (F5) e tente novamente.` 
          });
          return;
        }

        if (!targetId) {
          sendResponse({ success: false, error: `Não foi possível resolver o ID de @${username}. Recarregue a página (F5) e tente novamente.` });
          return;
        }

        const targetMode = request.targetMode || "both";
        let followers = [];
        let following = [];

        console.log(`[InSnitch] Extraindo @${profileInfo.username} (Modo: ${targetMode}, ID: ${targetId}, É conta própria: ${isOwn})`);

        // 2. Fetch Followers (if mode is 'both' or 'followers')
        if (targetMode === "both" || targetMode === "followers") {
          chrome.runtime.sendMessage({ action: "UPDATE_STATUS", message: "Coletando lista de seguidores..." });
          followers = await fetchUserList(targetId, "followers", (type, count) => {
            chrome.runtime.sendMessage({ action: "UPDATE_STATUS", message: `Coletando seguidores: ${count}...` });
          });

          if (profileInfo.followers_count > 10 && followers.length === 0) {
            sendResponse({ 
              success: false, 
              error: `O Instagram não retornou a lista de seguidores (0 de ${profileInfo.followers_count}). Aguarde alguns segundos e tente novamente.` 
            });
            return;
          }
        }

        // 3. Fetch Following (if mode is 'both' or 'following')
        if (targetMode === "both" || targetMode === "following") {
          chrome.runtime.sendMessage({ action: "UPDATE_STATUS", message: "Coletando quem o perfil segue..." });
          following = await fetchUserList(targetId, "following", (type, count) => {
            chrome.runtime.sendMessage({ action: "UPDATE_STATUS", message: `Coletando quem o perfil segue: ${count}...` });
          });

          if (profileInfo.following_count > 10 && following.length === 0) {
            sendResponse({ 
              success: false, 
              error: `O Instagram não retornou a lista de quem o perfil segue (0 de ${profileInfo.following_count}). Aguarde alguns segundos e tente novamente.` 
            });
            return;
          }
        }

        const packageData = {
          profile: {
            username: profileInfo.username,
            full_name: profileInfo.full_name,
            biography: profileInfo.biography,
            profile_pic_url: profileInfo.profile_pic_url,
            is_verified: profileInfo.is_verified,
            is_private: profileInfo.is_private,
            posts_count: profileInfo.posts_count,
            followers_count: profileInfo.followers_count || followers.length,
            following_count: profileInfo.following_count || following.length,
            is_own_account: isOwn
          },
          followers: followers,
          following: following,
          followers_count: profileInfo.followers_count || followers.length,
          following_count: profileInfo.following_count || following.length,
          posts_count: profileInfo.posts_count,
          target_mode: targetMode
        };

        sendResponse({ success: true, data: packageData });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true; // Keep channel open for async response
  }
});
