// InSnitch Native IndexedDB Engine
// High-performance client-side storage for profiles, historical snapshots, and comparisons

const DB_NAME = "insnitch_db";
const DB_VERSION = 2;

let dbInstance = null;

/**
 * Initializes and opens the InSnitch IndexedDB database.
 */
function openDB() {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      // 1. Profiles Store (Key: username)
      let profileStore;
      if (!db.objectStoreNames.contains("profiles")) {
        profileStore = db.createObjectStore("profiles", { keyPath: "username" });
      } else {
        profileStore = event.target.transaction.objectStore("profiles");
      }
      if (!profileStore.indexNames.contains("updated_at")) {
        profileStore.createIndex("updated_at", "updated_at", { unique: false });
      }

      // 2. Snapshots Store (Key: id autoIncrement)
      let snapStore;
      if (!db.objectStoreNames.contains("snapshots")) {
        snapStore = db.createObjectStore("snapshots", { keyPath: "id", autoIncrement: true });
      } else {
        snapStore = event.target.transaction.objectStore("snapshots");
      }
      if (!snapStore.indexNames.contains("username")) {
        snapStore.createIndex("username", "username", { unique: false });
      }
      if (!snapStore.indexNames.contains("timestamp")) {
        snapStore.createIndex("timestamp", "timestamp", { unique: false });
      }

      // 3. Settings Store (Key: key)
      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings", { keyPath: "key" });
      }
    };

    request.onsuccess = (event) => {
      dbInstance = event.target.result;
      resolve(dbInstance);
    };

    request.onerror = (event) => {
      console.error("[InSnitch DB] Erro ao abrir IndexedDB:", event.target.error);
      reject(event.target.error);
    };
  });
}

/**
 * Executes a transaction on the given stores.
 */
async function getStore(storeName, mode = "readonly") {
  const db = await openDB();
  const tx = db.transaction(storeName, mode);
  return tx.objectStore(storeName);
}

// ----------------------------------------------------
// PROFILES API
// ----------------------------------------------------

async function saveProfile(profileData) {
  const store = await getStore("profiles", "readwrite");
  const username = (profileData.username || "").toLowerCase().replace(/[@/]/g, "").trim();
  if (!username) throw new Error("Username inválido para salvar perfil.");

  const record = {
    username: username,
    full_name: profileData.full_name || username,
    biography: profileData.biography || "",
    profile_pic_url: profileData.profile_pic_url || "",
    is_verified: !!profileData.is_verified,
    is_private: !!profileData.is_private,
    is_own_account: !!profileData.is_own_account,
    posts_count: profileData.posts_count || 0,
    followers_count: profileData.followers_count || 0,
    following_count: profileData.following_count || 0,
    updated_at: new Date().toISOString()
  };

  return new Promise((resolve, reject) => {
    const req = store.put(record);
    req.onsuccess = () => resolve(record);
    req.onerror = (e) => reject(e.target.error);
  });
}

async function getProfile(username) {
  const cleanUsername = (username || "").toLowerCase().replace(/[@/]/g, "").trim();
  const store = await getStore("profiles", "readonly");

  return new Promise((resolve, reject) => {
    const req = store.get(cleanUsername);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = (e) => reject(e.target.error);
  });
}

async function getAllProfiles() {
  const store = await getStore("profiles", "readonly");

  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
      resolve(list);
    };
    req.onerror = (e) => reject(e.target.error);
  });
}

async function deleteProfile(username) {
  const cleanUsername = (username || "").toLowerCase().replace(/[@/]/g, "").trim();
  const db = await openDB();
  const tx = db.transaction(["profiles", "snapshots"], "readwrite");

  const profileStore = tx.objectStore("profiles");
  const snapStore = tx.objectStore("snapshots");

  return new Promise((resolve, reject) => {
    profileStore.delete(cleanUsername);

    // Delete all snapshots belonging to this profile
    const allReq = snapStore.getAll();
    allReq.onsuccess = () => {
      const allSnaps = allReq.result || [];
      for (const s of allSnaps) {
        if (s.username === cleanUsername) {
          snapStore.delete(s.id);
        }
      }
    };
    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e.target.error);
  });
}

async function deleteSnapshotsForProfile(username) {
  const cleanUsername = (username || "").toLowerCase().replace(/[@/]/g, "").trim();
  const db = await openDB();
  const tx = db.transaction("snapshots", "readwrite");
  const snapStore = tx.objectStore("snapshots");

  return new Promise((resolve, reject) => {
    const allReq = snapStore.getAll();
    allReq.onsuccess = () => {
      const allSnaps = allReq.result || [];
      for (const s of allSnaps) {
        if (s.username === cleanUsername) {
          snapStore.delete(s.id);
        }
      }
    };
    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e.target.error);
  });
}

// ----------------------------------------------------
// SNAPSHOTS API
// ----------------------------------------------------

async function saveSnapshot(data) {
  const store = await getStore("snapshots", "readwrite");
  const username = (data.username || "").toLowerCase().replace(/[@/]/g, "").trim();
  if (!username) throw new Error("Username inválido para snapshot.");

  // Deduplicate followers
  const seenFollowers = new Set();
  const cleanFollowers = [];
  for (const u of (data.followers || [])) {
    const un = (u.username || "").toLowerCase().trim();
    if (un && !seenFollowers.has(un)) {
      seenFollowers.add(un);
      cleanFollowers.push({
        username: un,
        full_name: u.full_name || "",
        profile_pic_url: u.profile_pic_url || "",
        is_verified: !!u.is_verified
      });
    }
  }

  // Deduplicate following
  const seenFollowing = new Set();
  const cleanFollowing = [];
  for (const u of (data.following || [])) {
    const un = (u.username || "").toLowerCase().trim();
    if (un && !seenFollowing.has(un)) {
      seenFollowing.add(un);
      cleanFollowing.push({
        username: un,
        full_name: u.full_name || "",
        profile_pic_url: u.profile_pic_url || "",
        is_verified: !!u.is_verified
      });
    }
  }

  const record = {
    username: username,
    timestamp: new Date().toISOString(),
    followers_count: data.followers_count ?? cleanFollowers.length,
    following_count: data.following_count ?? cleanFollowing.length,
    posts_count: data.posts_count || 0,
    note: data.note || "Sincronização via Extensão InSnitch",
    followers: cleanFollowers,
    following: cleanFollowing
  };

  return new Promise((resolve, reject) => {
    const req = store.add(record);
    req.onsuccess = (e) => {
      record.id = e.target.result;
      resolve(record);
    };
    req.onerror = (e) => reject(e.target.error);
  });
}

async function getSnapshotsForProfile(username) {
  const cleanUsername = (username || "").toLowerCase().replace(/[@/]/g, "").trim();
  const store = await getStore("snapshots", "readonly");

  return new Promise((resolve, reject) => {
    // Check if index exists, otherwise fallback to store.getAll()
    if (store.indexNames.contains("username")) {
      const index = store.index("username");
      const req = index.getAll(IDBKeyRange.only(cleanUsername));
      req.onsuccess = () => {
        const list = req.result || [];
        list.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
        resolve(list);
      };
      req.onerror = () => {
        fallbackGetAll();
      };
    } else {
      fallbackGetAll();
    }

    function fallbackGetAll() {
      const req = store.getAll();
      req.onsuccess = () => {
        const all = req.result || [];
        const filtered = all.filter(s => s.username === cleanUsername);
        filtered.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
        resolve(filtered);
      };
      req.onerror = (e) => reject(e.target.error);
    }
  });
}

async function getSnapshotById(id) {
  const store = await getStore("snapshots", "readonly");

  return new Promise((resolve, reject) => {
    const req = store.get(Number(id));
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = (e) => reject(e.target.error);
  });
}

async function getLatestTwoSnapshots(username) {
  const snapshots = await getSnapshotsForProfile(username);
  return {
    latest: snapshots.length > 0 ? snapshots[0] : null,
    previous: snapshots.length > 1 ? snapshots[1] : null
  };
}

async function deleteSnapshot(snapshotId) {
  const store = await getStore("snapshots", "readwrite");

  return new Promise((resolve, reject) => {
    const req = store.delete(Number(snapshotId));
    req.onsuccess = () => resolve(true);
    req.onerror = (e) => reject(e.target.error);
  });
}

// ----------------------------------------------------
// BACKUP & RESTORE API
// ----------------------------------------------------

async function exportDatabaseBackup() {
  const profiles = await getAllProfiles();
  const db = await openDB();
  const tx = db.transaction("snapshots", "readonly");
  const snapStore = tx.objectStore("snapshots");

  const snapshots = await new Promise((resolve, reject) => {
    const req = snapStore.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = (e) => reject(e.target.error);
  });

  return {
    app: "InSnitch",
    version: "1.0.0",
    exported_at: new Date().toISOString(),
    profiles: profiles,
    snapshots: snapshots
  };
}

async function importDatabaseBackup(backupData) {
  if (!backupData || !Array.isArray(backupData.profiles)) {
    throw new Error("Formato de backup inválido.");
  }

  const db = await openDB();
  const tx = db.transaction(["profiles", "snapshots"], "readwrite");
  const profileStore = tx.objectStore("profiles");
  const snapStore = tx.objectStore("snapshots");

  return new Promise((resolve, reject) => {
    for (const p of backupData.profiles) {
      profileStore.put(p);
    }
    if (Array.isArray(backupData.snapshots)) {
      for (const s of backupData.snapshots) {
        snapStore.put(s);
      }
    }

    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e.target.error);
  });
}

// Export functions to global scope for extension pages
window.InSnitchDB = {
  openDB,
  saveProfile,
  getProfile,
  getAllProfiles,
  deleteProfile,
  saveSnapshot,
  getSnapshotsForProfile,
  getSnapshotById,
  getLatestTwoSnapshots,
  deleteSnapshot,
  deleteSnapshotsForProfile,
  exportDatabaseBackup,
  importDatabaseBackup
};
