// InSnitch Standalone Dashboard Controller

let activeProfile = null;
let currentDiff = null;
let activeTab = "not_following_back";
let currentSnapshots = [];

document.addEventListener("DOMContentLoaded", async () => {
  setupEventListeners();
  await loadProfiles();
});

// 1. SETUP EVENT LISTENERS
function setupEventListeners() {
  // Profile Selector
  const selectProfile = document.getElementById("select-profile");
  selectProfile.addEventListener("change", async (e) => {
    if (e.target.value) {
      await switchProfile(e.target.value);
    }
  });

  // Metric Cards Click -> switches active tab
  document.querySelectorAll(".metric-card").forEach(card => {
    card.addEventListener("click", () => {
      const targetTab = card.dataset.tab;
      if (targetTab) {
        switchTab(targetTab);
      }
    });
  });

  // Tab Buttons Click
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const targetTab = btn.dataset.tab;
      if (targetTab) {
        switchTab(targetTab);
      }
    });
  });

  // Search & Filter
  const searchInput = document.getElementById("search-input");
  const filterVerified = document.getElementById("filter-verified");

  searchInput.addEventListener("input", () => renderUserList());
  filterVerified.addEventListener("change", () => renderUserList());

  // Export CSV
  document.getElementById("btn-export-csv").addEventListener("click", () => {
    if (!currentDiff || !activeProfile) return;
    const users = getFilteredUsers();
    const tabName = activeTab.replace(/_/g, "-");
    InSnitchExport.exportToCSV(users, `insnitch_${activeProfile.username}_${tabName}.csv`);
  });

  // Backup Export
  document.getElementById("btn-export-backup").addEventListener("click", async () => {
    try {
      const backup = await InSnitchDB.exportDatabaseBackup();
      const dateStr = new Date().toISOString().split("T")[0];
      InSnitchExport.downloadJSON(backup, `insnitch_backup_${dateStr}.json`);
    } catch (err) {
      alert("Erro ao exportar backup: " + err.message);
    }
  });

  // Backup Import Trigger
  const fileInput = document.getElementById("input-backup-file");
  document.getElementById("btn-import-backup-trigger").addEventListener("click", () => {
    fileInput.click();
  });

  fileInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const data = await InSnitchExport.readFileAsJSON(file);
      await InSnitchDB.importDatabaseBackup(data);
      alert("Backup restaurado com sucesso!");
      await loadProfiles();
    } catch (err) {
      alert("Falha ao restaurar backup: " + err.message);
    } finally {
      fileInput.value = "";
    }
  });

  // Delete Profile
  document.getElementById("btn-delete-profile").addEventListener("click", async () => {
    if (!activeProfile) return;
    const confirmDelete = confirm(`Deseja realmente excluir o perfil @${activeProfile.username} e todo o seu histórico de análises?`);
    if (confirmDelete) {
      await InSnitchDB.deleteProfile(activeProfile.username);
      await loadProfiles();
    }
  });

  // Clear Profile History (Wipes snapshots but keeps profile)
  const btnClearHistory = document.getElementById("btn-clear-history");
  if (btnClearHistory) {
    btnClearHistory.addEventListener("click", async () => {
      if (!activeProfile) return;
      const confirmClear = confirm(`Deseja limpar todo o histórico de análises salvas de @${activeProfile.username}? O perfil continuará cadastrado.`);
      if (confirmClear) {
        await InSnitchDB.deleteSnapshotsForProfile(activeProfile.username);
        await switchProfile(activeProfile.username);
      }
    });
  }

  // Toggle Profile Context Badge (Sua Conta <-> Perfil Monitorado)
  const contextBadgeBtn = document.getElementById("profile-context-badge");
  if (contextBadgeBtn) {
    contextBadgeBtn.addEventListener("click", async () => {
      if (!activeProfile) return;
      activeProfile.is_own_account = !activeProfile.is_own_account;
      await InSnitchDB.saveProfile(activeProfile);
      await switchProfile(activeProfile.username);
    });
  }

  // Fix Contamination Button
  const btnFixContamination = document.getElementById("btn-fix-contamination");
  if (btnFixContamination) {
    btnFixContamination.addEventListener("click", async () => {
      if (!activeProfile) return;
      await InSnitchDB.deleteSnapshotsForProfile(activeProfile.username);
      await switchProfile(activeProfile.username);
    });
  }

  // Compare Selectors Change Listeners
  const selectCurrent = document.getElementById("select-compare-current");
  const selectPrevious = document.getElementById("select-compare-previous");
  if (selectCurrent) {
    selectCurrent.addEventListener("change", () => recalculateFromSelectedSnapshots());
  }
  if (selectPrevious) {
    selectPrevious.addEventListener("change", () => recalculateFromSelectedSnapshots());
  }

  // Snapshot Actions Handler (via Event Delegation: Excluir e Comparar com Esta)
  const snapshotsList = document.getElementById("snapshots-list");
  if (snapshotsList) {
    snapshotsList.addEventListener("click", async (e) => {
      const deleteBtn = e.target.closest(".btn-delete-snapshot");
      if (deleteBtn) {
        const snapshotId = deleteBtn.dataset.id;
        if (!snapshotId) return;

        const confirmDelete = confirm("Deseja realmente excluir esta análise do histórico?");
        if (confirmDelete && activeProfile) {
          await InSnitchDB.deleteSnapshot(Number(snapshotId));
          await switchProfile(activeProfile.username);
        }
        return;
      }

      const compareBtn = e.target.closest(".btn-compare-with");
      if (compareBtn) {
        const snapshotId = compareBtn.dataset.id;
        const selectPrev = document.getElementById("select-compare-previous");
        if (selectPrev) {
          selectPrev.value = snapshotId;
          recalculateFromSelectedSnapshots();
          switchTab("not_following_back");
        }
      }
    });
  }
}

// 2. LOAD ALL PROFILES
async function loadProfiles() {
  const profiles = await InSnitchDB.getAllProfiles();
  const selectProfile = document.getElementById("select-profile");
  const emptyState = document.getElementById("empty-state");
  const dashboardContent = document.getElementById("dashboard-content");

  if (!profiles || profiles.length === 0) {
    emptyState.classList.remove("hidden");
    dashboardContent.classList.add("hidden");
    selectProfile.innerHTML = '<option value="">Nenhum perfil salvo</option>';
    return;
  }

  emptyState.classList.add("hidden");
  dashboardContent.classList.remove("hidden");

  // Populate dropdown
  selectProfile.innerHTML = profiles.map(p => 
    `<option value="${p.username}">@${p.username} (${p.full_name || p.username})</option>`
  ).join("");

  // Check URL param or pick first profile
  const urlParams = new URLSearchParams(window.location.search);
  const requestedUsername = (urlParams.get("profile") || "").toLowerCase().trim();

  const initialProfile = profiles.find(p => p.username === requestedUsername) || profiles[0];
  selectProfile.value = initialProfile.username;
  await switchProfile(initialProfile.username);
}

// 3. SWITCH ACTIVE PROFILE
async function switchProfile(username) {
  activeProfile = await InSnitchDB.getProfile(username);
  if (!activeProfile) return;

  // Reset search and filters to prevent cross-account filter conflicts
  document.getElementById("search-input").value = "";
  document.getElementById("filter-verified").value = "all";

  // Context Badge & Perspective Labels
  const isOwn = !!activeProfile.is_own_account;
  const contextBadge = document.getElementById("profile-context-badge");
  if (isOwn) {
    contextBadge.innerText = "Sua Conta";
    contextBadge.className = "profile-context-badge own";
  } else {
    contextBadge.innerText = "Perfil Monitorado";
    contextBadge.className = "profile-context-badge tracked";
  }

  const uName = `@${activeProfile.username}`;
  if (isOwn) {
    document.getElementById("title-not-following").innerText = "Não te seguem de volta";
    document.getElementById("sub-not-following").innerText = "Você segue, mas não te seguem";
    document.getElementById("title-lost-followers").innerText = "Deixaram de te seguir";
    document.getElementById("sub-lost-followers").innerText = "Saíram da sua lista de seguidores";
    document.getElementById("title-lost-following").innerText = "Você deixou de seguir";
    document.getElementById("sub-lost-following").innerText = "Contas que você deu unfollow";
    document.getElementById("title-new-followers").innerText = "Novos seguidores";
    document.getElementById("sub-new-followers").innerText = "Entraram desde o último scan";
    document.getElementById("title-new-following").innerText = "Você começou a seguir";
    document.getElementById("sub-new-following").innerText = "Contas que você começou a seguir";

    document.getElementById("tab-label-not-following").innerText = "Não te seguem de volta";
    document.getElementById("tab-label-lost-followers").innerText = "Deixaram de te seguir";
    document.getElementById("tab-label-lost-following").innerText = "Você deixou de seguir";
    document.getElementById("tab-label-new-followers").innerText = "Novos seguidores";
    document.getElementById("tab-label-new-following").innerText = "Você começou a seguir";
  } else {
    document.getElementById("title-not-following").innerText = `Não seguem ${uName}`;
    document.getElementById("sub-not-following").innerText = `Seguidos que não seguem ${uName} de volta`;
    document.getElementById("title-lost-followers").innerText = `Deixaram de seguir ${uName}`;
    document.getElementById("sub-lost-followers").innerText = `Saíram dos seguidores de ${uName}`;
    document.getElementById("title-lost-following").innerText = `${uName} deixou de seguir`;
    document.getElementById("sub-lost-following").innerText = `Contas que ${uName} deu unfollow`;
    document.getElementById("title-new-followers").innerText = "Novos seguidores";
    document.getElementById("sub-new-followers").innerText = `Começaram a seguir ${uName}`;
    document.getElementById("title-new-following").innerText = `${uName} começou a seguir`;
    document.getElementById("sub-new-following").innerText = `Contas que ${uName} começou a seguir`;

    document.getElementById("tab-label-not-following").innerText = "Não seguem de volta";
    document.getElementById("tab-label-lost-followers").innerText = "Deixaram de seguir";
    document.getElementById("tab-label-lost-following").innerText = "Deixou de seguir";
    document.getElementById("tab-label-new-followers").innerText = "Novos seguidores";
    document.getElementById("tab-label-new-following").innerText = "Começou a seguir";
  }

  // Render Hero
  document.getElementById("profile-avatar").src = activeProfile.profile_pic_url || "icons/icon128.png";
  document.getElementById("profile-name").innerText = activeProfile.full_name || activeProfile.username;
  document.getElementById("profile-link").innerText = `@${activeProfile.username} ↗`;
  document.getElementById("profile-link").href = `https://www.instagram.com/${activeProfile.username}/`;

  const verifiedBadge = document.getElementById("profile-verified-badge");
  if (activeProfile.is_verified) {
    verifiedBadge.classList.remove("hidden");
  } else {
    verifiedBadge.classList.add("hidden");
  }

  const bioEl = document.getElementById("profile-bio");
  bioEl.innerText = activeProfile.biography || "";

  document.getElementById("hero-followers-count").innerText = (activeProfile.followers_count || 0).toLocaleString();
  document.getElementById("hero-following-count").innerText = (activeProfile.following_count || 0).toLocaleString();
  document.getElementById("hero-posts-count").innerText = (activeProfile.posts_count || 0).toLocaleString();

  // Format updated timestamp
  if (activeProfile.updated_at) {
    const d = new Date(activeProfile.updated_at);
    document.getElementById("profile-last-sync").innerText = `Última sinc: ${d.toLocaleDateString()} às ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }

  // Load all snapshots and populate temporal compare selectors
  currentSnapshots = await InSnitchDB.getSnapshotsForProfile(username);

  // Check for contaminated snapshots from earlier versions
  const contaminationBanner = document.getElementById("contamination-banner");
  if (contaminationBanner) {
    let isContaminated = false;
    if (!isOwn && currentSnapshots.length > 0) {
      try {
        const allProfiles = await InSnitchDB.getAllProfiles();
        const ownProf = allProfiles.find(p => p.is_own_account);
        if (ownProf) {
          const ownSnaps = await InSnitchDB.getSnapshotsForProfile(ownProf.username);
          if (ownSnaps.length > 0 && ownSnaps[0].followers && currentSnapshots[0].followers) {
            const ownCount = ownSnaps[0].followers.length;
            const currCount = currentSnapshots[0].followers.length;
            if (ownCount > 0 && ownCount === currCount) {
              const sampleMatch = currentSnapshots[0].followers.slice(0, 5).every((u, i) => u.username === ownSnaps[0].followers[i]?.username);
              if (sampleMatch) isContaminated = true;
            }
          }
        }
      } catch (e) {}
    }
    if (isContaminated) {
      contaminationBanner.classList.remove("hidden");
    } else {
      contaminationBanner.classList.add("hidden");
    }
  }

  populateCompareSelectors();
}

// 3.1 POPULATE TEMPORAL COMPARE SELECTORS
function populateCompareSelectors() {
  const selectCurrent = document.getElementById("select-compare-current");
  const selectPrevious = document.getElementById("select-compare-previous");
  const compareBar = document.getElementById("compare-bar");

  if (!currentSnapshots || currentSnapshots.length === 0) {
    if (compareBar) compareBar.classList.add("hidden");
    currentDiff = InSnitchDiff.calculateDiff({ id: 0, followers: [], following: [] });
    updateMetricsDisplay();
    switchTab(activeTab);
    return;
  }

  if (compareBar) compareBar.classList.remove("hidden");

  const formatOpt = (s) => {
    const d = new Date(s.timestamp);
    const dateStr = d.toLocaleDateString() + " " + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const fCount = s.followers_count || (s.followers ? s.followers.length : 0);
    const ingCount = s.following_count || (s.following ? s.following.length : 0);
    if (fCount > 0 && ingCount > 0) {
      return `${dateStr} (${fCount} seg. / ${ingCount} seguindo)`;
    } else if (fCount > 0) {
      return `${dateStr} (${fCount} seg.)`;
    } else {
      return `${dateStr} (${ingCount} seguindo)`;
    }
  };

  // Populate Analysis A (Current)
  selectCurrent.innerHTML = currentSnapshots.map((s, idx) => 
    `<option value="${s.id}" ${idx === 0 ? 'selected' : ''}>${formatOpt(s)}</option>`
  ).join("");

  // Populate Analysis B (Previous comparison target)
  let prevOptions = `<option value="none">Baseline (Sem comparação temporal)</option>`;
  prevOptions += currentSnapshots.map((s, idx) => 
    `<option value="${s.id}" ${idx === 1 ? 'selected' : ''}>${formatOpt(s)}</option>`
  ).join("");
  selectPrevious.innerHTML = prevOptions;

  recalculateFromSelectedSnapshots();
}

// 3.2 RECALCULATE METRICS ACCORDING TO SELECTED SNAPSHOT PAIR
function recalculateFromSelectedSnapshots() {
  const selectCurrent = document.getElementById("select-compare-current");
  const selectPrevious = document.getElementById("select-compare-previous");
  const statusText = document.getElementById("compare-status-text");

  if (!currentSnapshots || currentSnapshots.length === 0) return;

  const currentId = Number(selectCurrent.value);
  const prevVal = selectPrevious.value;

  const currSnap = currentSnapshots.find(s => s.id === currentId) || currentSnapshots[0];
  let prevSnap = null;

  if (prevVal !== "none") {
    prevSnap = currentSnapshots.find(s => s.id === Number(prevVal)) || null;
  }

  if (currSnap && prevSnap && currSnap.id === prevSnap.id) {
    statusText.innerText = "⚠️ Comparando a mesma análise (diferenças temporais zeradas).";
  } else if (currSnap && prevSnap) {
    const d1 = new Date(currSnap.timestamp);
    const d2 = new Date(prevSnap.timestamp);
    const diffTime = Math.abs(d1 - d2);
    const diffHours = Math.round(diffTime / (1000 * 60 * 60));
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
    const timeLabel = diffDays >= 1 ? `~${diffDays} dia(s)` : `~${diffHours} hora(s)`;
    statusText.innerText = `Comparando ${d1.toLocaleDateString()} com ${d2.toLocaleDateString()} (intervalo de ${timeLabel})`;
  } else {
    statusText.innerText = "Modo estático: Exibindo reciprocidade da análise selecionada.";
  }

  currentDiff = InSnitchDiff.calculateDiff(currSnap, prevSnap);
  updateMetricsDisplay();
  switchTab(activeTab);
}

// 4. UPDATE METRIC CARDS & TAB BADGES
function updateMetricsDisplay() {
  if (!currentDiff) return;

  const counts = currentDiff.counts;

  document.getElementById("count-not-following").innerText = counts.not_following_back_count.toLocaleString();
  document.getElementById("count-fans").innerText = counts.fans_count.toLocaleString();
  document.getElementById("count-new-followers").innerText = `+${counts.new_followers_count}`;
  document.getElementById("count-lost-followers").innerText = `-${counts.lost_followers_count}`;
  document.getElementById("count-lost-following").innerText = `-${counts.lost_following_count}`;
  document.getElementById("count-new-following").innerText = `+${counts.new_following_count}`;
  document.getElementById("count-mutual").innerText = counts.mutual_count.toLocaleString();

  // Tab badges
  document.getElementById("tab-badge-not-following").innerText = counts.not_following_back_count;
  document.getElementById("tab-badge-fans").innerText = counts.fans_count;
  document.getElementById("tab-badge-new").innerText = counts.new_followers_count;
  document.getElementById("tab-badge-lost").innerText = counts.lost_followers_count;
  document.getElementById("tab-badge-lost-following").innerText = counts.lost_following_count;
  document.getElementById("tab-badge-following").innerText = counts.new_following_count;
  document.getElementById("tab-badge-mutual").innerText = counts.mutual_count;
  document.getElementById("tab-badge-snapshots").innerText = currentSnapshots.length;
}

// 5. SWITCH TAB
function switchTab(tabKey) {
  activeTab = tabKey;

  // Update Tab buttons active state
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === tabKey);
  });

  // Update Metric cards active state
  document.querySelectorAll(".metric-card").forEach(card => {
    card.classList.toggle("active", card.dataset.tab === tabKey);
  });

  const userListSection = document.getElementById("user-list-section");
  const historySection = document.getElementById("snapshots-history-section");

  if (tabKey === "snapshots_history") {
    userListSection.classList.add("hidden");
    historySection.classList.remove("hidden");
    renderSnapshotsHistory();
  } else {
    userListSection.classList.remove("hidden");
    historySection.classList.add("hidden");
    renderUserList();
  }
}

// 6. FILTER USERS FOR CURRENT TAB
function getFilteredUsers() {
  if (!currentDiff) return [];

  const rawList = currentDiff.diffs[activeTab] || [];
  const search = document.getElementById("search-input").value.toLowerCase().trim();
  const filterVerified = document.getElementById("filter-verified").value;

  return rawList.filter(u => {
    const usernameMatch = (u.username || "").toLowerCase().includes(search);
    const fullNameMatch = (u.full_name || "").toLowerCase().includes(search);
    const matchesSearch = !search || usernameMatch || fullNameMatch;

    const matchesVerified = filterVerified === "all" || (filterVerified === "verified" && u.is_verified);

    return matchesSearch && matchesVerified;
  });
}

// 7. RENDER USER LIST
function getAvatarHtml(u) {
  const initial = (u.username || "?").charAt(0).toUpperCase();
  const pic = u.profile_pic_url;

  if (pic) {
    return `<img src="${pic}" alt="${u.username}" class="user-card-avatar" referrerpolicy="no-referrer" onerror="this.outerHTML='<div class=\\'user-card-avatar avatar-fallback\\'>${initial}</div>'">`;
  }
  return `<div class="user-card-avatar avatar-fallback">${initial}</div>`;
}

// 7. RENDER USER LIST
function renderUserList() {
  const container = document.getElementById("users-container");
  const users = getFilteredUsers();

  if (users.length === 0) {
    container.innerHTML = `
      <div class="empty-user-list">
        Nenhum usuário encontrado nesta lista.
      </div>
    `;
    return;
  }

  container.innerHTML = users.map(u => {
    const verifiedIcon = u.is_verified 
      ? `<span class="verified-badge" title="Verificado">✓</span>` 
      : "";

    return `
      <div class="user-card-item">
        <div class="user-card-left">
          ${getAvatarHtml(u)}
          <div class="user-card-names">
            <a href="https://www.instagram.com/${u.username}/" target="_blank" class="user-card-handle">
              <span>@${u.username}</span>
              ${verifiedIcon}
            </a>
            <span class="user-card-fullname">${u.full_name || u.username}</span>
          </div>
        </div>
        <div class="user-card-right">
          <a href="https://www.instagram.com/${u.username}/" target="_blank" class="user-link-btn">
            Instagram ↗
          </a>
        </div>
      </div>
    `;
  }).join("");
}

// 8. RENDER SNAPSHOTS HISTORY
function renderSnapshotsHistory() {
  const container = document.getElementById("snapshots-list");

  if (!currentSnapshots || currentSnapshots.length === 0) {
    container.innerHTML = `<div class="empty-user-list">Nenhum histórico de scan registrado.</div>`;
    return;
  }

  container.innerHTML = currentSnapshots.map(s => {
    const date = new Date(s.timestamp);
    const formattedDate = date.toLocaleDateString() + " às " + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    return `
      <div class="snapshot-item">
        <div class="snapshot-item-left">
          <span class="snapshot-timestamp">${formattedDate}</span>
          <span class="snapshot-note">${s.note || 'Sincronização InSnitch'}</span>
        </div>
        <div class="snapshot-item-right">
          <div class="snapshot-metrics-mini">
            <span><strong>${(s.followers_count || (s.followers ? s.followers.length : 0)).toLocaleString()}</strong> seguidores</span>
            <span><strong>${(s.following_count || (s.following ? s.following.length : 0)).toLocaleString()}</strong> seguindo</span>
          </div>
          <button type="button" class="btn-compare-with" data-id="${s.id}" title="Definir esta análise como base de comparação">
            Comparar com Esta
          </button>
          <button type="button" class="btn-delete-snapshot" data-id="${s.id}">
            Excluir Análise
          </button>
        </div>
      </div>
    `;
  }).join("");
}
