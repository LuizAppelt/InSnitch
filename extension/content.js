// InSnitch Content Script - Smart Multi-Route Cascade Collector
console.log("[InSnitch] Content script ativo na aba do Instagram.");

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

// Extract profile details and target user ID from internal APIs and DOM
async function extractProfileInfo(username) {
  const isOwn = checkIsOwnProfile(username);
  const loggedInId = getCookie('ds_user_id');

  let profile = {
    id: isOwn && loggedInId ? loggedInId : null,
    username: username,
    full_name: "",
    biography: "",
    profile_pic_url: "",
    is_verified: false,
    is_private: false,
    posts_count: 0,
    followers_count: 0,
    following_count: 0,
    is_own_account: isOwn
  };

  // Strategy 1: Search API (/api/v1/users/search/?q=username)
  // Highly reliable on Instagram web, returns pk, full_name, profile_pic_url, is_verified, is_private
  try {
    const csrf = getCsrfToken();
    const searchHeaders = {
      'x-ig-app-id': '936619743392459',
      'x-requested-with': 'XMLHttpRequest',
      'x-ig-www-claim': '0',
      'Accept': '*/*'
    };
    if (csrf) searchHeaders['x-csrftoken'] = csrf;

    const searchRes = await fetch(`/api/v1/users/search/?q=${encodeURIComponent(username)}`, {
      credentials: 'include',
      headers: searchHeaders
    });

    if (searchRes.ok) {
      const searchData = await searchRes.json();
      const match = (searchData.users || []).find(u => (u.username || "").toLowerCase() === username.toLowerCase());
      if (match) {
        const foundId = String(match.pk || match.pk_id || match.id || "");
        if (foundId) {
          profile.id = foundId;
          profile.full_name = match.full_name || profile.full_name;
          profile.profile_pic_url = match.profile_pic_url || profile.profile_pic_url;
          profile.is_verified = !!match.is_verified;
          profile.is_private = !!match.is_private;
          console.log(`[InSnitch] Target ID resolvido via Search API para @${username}: ${foundId} (Conta própria: ${isOwn})`);
        }
      }
    }
  } catch (err) {
    console.warn("[InSnitch] Busca via Search API falhou:", err);
  }

  // Strategy 2: web_profile_info
  if (!profile.id || !profile.followers_count) {
    try {
      const csrf = getCsrfToken();
      const headers = {
        'x-ig-app-id': '936619743392459',
        'x-asbd-id': '129477',
        'x-requested-with': 'XMLHttpRequest',
        'x-ig-www-claim': '0',
        'Accept': '*/*'
      };
      if (csrf) headers['x-csrftoken'] = csrf;

      const res = await fetch(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`, {
        headers,
        credentials: 'include'
      });

      if (res.ok) {
        const data = await res.json();
        const u = data?.data?.user;
        if (u) {
          profile.id = String(u.id);
          profile.full_name = u.full_name || profile.full_name;
          profile.biography = u.biography || profile.biography;
          profile.profile_pic_url = u.profile_pic_url_hd || u.profile_pic_url || profile.profile_pic_url;
          profile.is_verified = u.is_verified || profile.is_verified;
          profile.is_private = u.is_private || profile.is_private;
          profile.posts_count = u.edge_owner_to_timeline_media?.count || profile.posts_count;
          profile.followers_count = u.edge_followed_by?.count || profile.followers_count;
          profile.following_count = u.edge_follow?.count || profile.following_count;
          console.log(`[InSnitch] Dados obtidos via web_profile_info para @${username} (ID: ${profile.id})`);
        }
      }
    } catch (e) {
      console.warn("[InSnitch] web_profile_info indisponível:", e);
    }
  }

  // Strategy 3: HTML / DOM script tags regex
  if (!profile.id) {
    try {
      const html = document.documentElement.innerHTML;
      const p1 = new RegExp(`"id":"(\\d+)","username":"${username}"`, 'i');
      const p2 = new RegExp(`"username":"${username}","id":"(\\d+)"`, 'i');
      const p3 = new RegExp(`"pk":"(\\d+)"[\\s\\S]{0,200}"username":"${username}"`, 'i');
      const p4 = new RegExp(`"username":"${username}"[\\s\\S]{0,200}"pk":"(\\d+)"`, 'i');

      const m = html.match(p1) || html.match(p2) || html.match(p3) || html.match(p4);
      if (m && m[1]) {
        profile.id = String(m[1]);
        console.log(`[InSnitch] Target ID extraído do HTML para @${username}: ${profile.id}`);
      }
    } catch (e) {}
  }

  // Strategy 4: Fallback from DOM elements for visual metadata
  const nameEl = document.querySelector('header section h2, header section h1');
  const bioEl = document.querySelector('header section h1 + div, header section .-vDIg');
  const avatarEl = document.querySelector('header img');

  if (!profile.full_name && nameEl) profile.full_name = nameEl.innerText.trim();
  if (!profile.biography && bioEl) profile.biography = bioEl.innerText.trim();
  if (!profile.profile_pic_url && avatarEl) profile.profile_pic_url = avatarEl.src;

  // Extract count numbers from header links if not populated yet
  if (!profile.followers_count) {
    try {
      const followersLink = document.querySelector('a[href$="/followers/"] span, a[href$="/followers/"] [title]');
      if (followersLink) {
        const title = followersLink.getAttribute("title") || followersLink.innerText;
        profile.followers_count = parseInt(title.replace(/\D/g, ""), 10) || 0;
      }
    } catch (e) {}
  }

  if (!profile.following_count) {
    try {
      const followingLink = document.querySelector('a[href$="/following/"] span, a[href$="/following/"] [title]');
      if (followingLink) {
        const title = followingLink.getAttribute("title") || followingLink.innerText;
        profile.following_count = parseInt(title.replace(/\D/g, ""), 10) || 0;
      }
    } catch (e) {}
  }

  // Final check: If own profile confirmed, ensure ID is set from ds_user_id
  if (isOwn && !profile.id && loggedInId) {
    profile.id = loggedInId;
  }

  return profile;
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

  for (const route of routes) {
    try {
      console.log(`[InSnitch] Testando ${route.name} para ${type}...`);
      const res = await fetch(route.url, {
        headers: {
          ...headers,
          'User-Agent': navigator.userAgent
        },
        credentials: 'include'
      });

      if (!res.ok) {
        console.warn(`[InSnitch] ${route.name} respondeu com HTTP ${res.status}`);
        continue;
      }

      const text = await res.text();
      if (!text.startsWith("{")) {
        console.warn(`[InSnitch] ${route.name} retornou HTML em vez de JSON.`);
        continue;
      }

      const data = JSON.parse(text);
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

  return { success: false, users: [], nextCursor: null };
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
    'x-asbd-id': '129477',
    'x-requested-with': 'XMLHttpRequest',
    'x-ig-www-claim': '0',
    'Accept': '*/*'
  };
  if (csrf) headers['x-csrftoken'] = csrf;

  console.log(`[InSnitch] Iniciando extração em cascata para ${type} (User ID: ${userId}, CSRF: ${csrf ? 'OK' : 'Ausente'})...`);

  // Up to 200 pages (~10,000 users)
  for (let page = 0; page < 200; page++) {
    const result = await fetchPageWithCascade(userId, type, maxId, headers);

    if (!result.success || result.users.length === 0) {
      console.log(`[InSnitch] Fim da paginação de ${type}. Total consolidado: ${users.length}`);
      break;
    }

    for (const u of result.users) {
      const clean = (u.username || "").toLowerCase().trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);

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

    maxId = result.nextCursor;
    if (!maxId || seenCursors.has(maxId)) {
      break;
    }
    seenCursors.add(maxId);

    // Small delay between pages
    await new Promise(r => setTimeout(r, 350));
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
