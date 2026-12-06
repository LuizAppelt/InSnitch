let currentDetectedUsername = null;
let currentTabId = null;

document.addEventListener("DOMContentLoaded", async () => {
  try {
    await InSnitchDB.openDB();
  } catch (e) {
    console.error("Erro ao iniciar DB local:", e);
  }
  await detectActiveTabProfile();
  await loadMuseSettings();
  setupEventListeners();
});

// Sincronizar com a Muse: opt-in, token so em chrome.storage.local.
// O sync usa a lista de seguidores JA coletada nesta sincronizacao e
// envia para data/muse_snapshot.json no GitHub. Nunca envia lista vazia:
// no modo "Seguindo" nao ha seguidores, entao o sync e pulado para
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
    setStatus("Sync com a Muse pulado: o modo 'Seguindo' nao traz seguidores. Use Completo ou Seguidores.");
    return;
  }
  const followers = extractedData?.followers || [];
  const expected = extractedData?.followers_count || 0;
  if (followers.length === 0) {
    setStatus("Sync com a Muse pulado: nenhuma lista de seguidores para enviar (lista vazia nao sobrescreve o snapshot anterior).");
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

// 1. Detect profile in active tab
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
      hintEl.innerText = "Pronto para sincronizar seguidores e quem segue.";
      btnSync.disabled = false;

      // Check account size and ownership to adapt modes
      chrome.tabs.sendMessage(currentTabId, { action: "GET_CURRENT_PROFILE" }, (info) => {
        if (chrome.runtime.lastError || !info) return;

        const isLargeThirdParty = !info.isOwnProfile && info.followersCount > 1500;
        const btnBoth = document.getElementById("btn-mode-both");
        const btnFollowers = document.getElementById("btn-mode-followers");
        const btnFollowing = document.getElementById("btn-mode-following");
        const largeNotice = document.getElementById("large-account-notice");

        if (isLargeThirdParty) {
          btnBoth.classList.add("hidden");
          btnFollowers.classList.add("hidden");
          largeNotice.classList.remove("hidden");

          // Auto-select following
          document.querySelectorAll(".target-btn").forEach(b => b.classList.remove("active"));
          btnFollowing.classList.add("active");
          currentTargetMode = "following";
          localStorage.setItem("insnitch_target_mode", "following");
        } else {
          btnBoth.classList.remove("hidden");
          btnFollowers.classList.remove("hidden");
          largeNotice.classList.add("hidden");
        }
      });
    } else {
      usernameEl.innerText = "Feed / Página Inicial";
      hintEl.innerText = "Navegue até a página de um perfil para sincronizar.";
      btnSync.disabled = true;
    }
  } catch (e) {
    usernameEl.innerText = "Erro na leitura";
  }
}

// 2. Listen for background status updates
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "UPDATE_STATUS") {
    const progressText = document.getElementById("progress-text");
    if (progressText) progressText.innerText = msg.message;
  }
});

// 3. Setup Buttons and Extraction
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

          progressText.innerText = "Salvando no Banco Local (IndexedDB)...";

          try {
            const payload = response.data;
            const username = currentDetectedUsername;

            // 1. Save profile
            await InSnitchDB.saveProfile(payload.profile);

            // 2. Check previous snapshot for mode preservation
            const { latest: prevSnapshot } = await InSnitchDB.getLatestTwoSnapshots(username);

            let safePrevSnapshot = prevSnapshot;
            // If this is a monitored profile, check if prevSnapshot followers were contaminated by own account
            if (!payload.profile.is_own_account && prevSnapshot && prevSnapshot.followers?.length > 0) {
              try {
                const allProfiles = await InSnitchDB.getAllProfiles();
                const ownProfile = allProfiles.find(p => p.is_own_account);
                if (ownProfile) {
                  const { latest: ownLatest } = await InSnitchDB.getLatestTwoSnapshots(ownProfile.username);
                  if (ownLatest && ownLatest.followers?.length === prevSnapshot.followers.length) {
                    const sampleMatch = prevSnapshot.followers.slice(0, 5).every((u, i) => u.username === ownLatest.followers[i]?.username);
                    if (sampleMatch) {
                      console.warn("[InSnitch] Descartando seguidores contaminados de snapshot anterior.");
                      safePrevSnapshot = null;
                    }
                  }
                }
              } catch (e) {}
            }

            let finalFollowers = payload.followers || [];
            let finalFollowing = payload.following || [];

            if (currentTargetMode === "following" && safePrevSnapshot) {
              finalFollowers = safePrevSnapshot.followers || [];
            } else if (currentTargetMode === "followers" && safePrevSnapshot) {
              finalFollowing = safePrevSnapshot.following || [];
            }

            // 3. Save snapshot
            const noteText = currentTargetMode === "following" 
              ? "Sincronizado apenas Seguidos" 
              : (currentTargetMode === "followers" ? "Sincronizado apenas Seguidores" : "Sincronização Completa");

            const newSnapshot = await InSnitchDB.saveSnapshot({
              username: username,
              followers: finalFollowers,
              following: finalFollowing,
              followers_count: payload.followers_count || finalFollowers.length,
              following_count: payload.following_count || finalFollowing.length,
              posts_count: payload.posts_count || 0,
              note: noteText
            });

            // 4. Calculate diff locally
            const diffResult = InSnitchDiff.calculateDiff(newSnapshot, prevSnapshot);
            const counts = diffResult.counts || {};

            // 5. Show Result Card
            progressBox.classList.add("hidden");
            resultCard.classList.remove("hidden");

            document.getElementById("res-new").innerText = `+${counts.new_followers_count || 0}`;
            document.getElementById("res-lost").innerText = `-${counts.lost_followers_count || 0}`;
            document.getElementById("res-following").innerText = `+${counts.new_following_count || 0}`;
            document.getElementById("res-not-following").innerText = (counts.not_following_back_count || 0).toLocaleString();

            // Sync com a Muse (opt-in): nao bloqueia o resultado local.
            await syncWithMuse(response.data, currentTargetMode);
            btnSync.disabled = false;

          } catch (storageErr) {
            // O banco local falhou, mas a lista ja foi coletada: o
            // sync com a Muse (via GitHub) tenta mesmo assim antes de mostrar o erro local.
            await syncWithMuse(response.data, currentTargetMode);
            progressBox.classList.add("hidden");
            errorBox.classList.remove("hidden");
            errorText.innerText = `Erro ao gravar no banco local: ${storageErr.message}`;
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
    const dashboardUrl = chrome.runtime.getURL("dashboard.html" + (currentDetectedUsername ? `?profile=${encodeURIComponent(currentDetectedUsername)}` : ""));
    chrome.tabs.create({ url: dashboardUrl });
  });
}
