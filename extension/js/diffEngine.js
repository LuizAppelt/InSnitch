// InSnitch Native Diff Engine
// Computes exact set differences, reciprocity metrics, unfollows, and historical comparisons

function _isGhostUser(user) {
  const pic = user?.profile_pic_url || "";
  if (!pic) return true;
  if (pic.includes("anonymous_profile_picture") || pic.includes("default_avatar") || pic.includes("44884218_345707102883719")) {
    return true;
  }
  return false;
}

function _usersToMap(userList) {
  const map = new Map();
  for (const u of (userList || [])) {
    const un = (u.username || "").toLowerCase().trim();
    if (un) {
      map.set(un, u);
    }
  }
  return map;
}

/**
 * Calculates complete diff between current and previous snapshot.
 * @param {Object} currentSnapshot - { id, followers: [], following: [] }
 * @param {Object|null} previousSnapshot - { id, followers: [], following: [] }
 */
function calculateDiff(currentSnapshot, previousSnapshot = null) {
  if (!currentSnapshot) {
    throw new Error("currentSnapshot é obrigatório para calcular o diff.");
  }

  const currFollowersMap = _usersToMap(currentSnapshot.followers);
  const currFollowingMap = _usersToMap(currentSnapshot.following);

  const currFollowersSet = new Set(currFollowersMap.keys());
  const currFollowingSet = new Set(currFollowingMap.keys());

  // 1. Reciprocity Sets
  const notFollowingBackList = [];
  for (const un of currFollowingSet) {
    if (!currFollowersSet.has(un)) {
      notFollowingBackList.push(currFollowingMap.get(un));
    }
  }

  const fansList = [];
  for (const un of currFollowersSet) {
    if (!currFollowingSet.has(un)) {
      fansList.push(currFollowersMap.get(un));
    }
  }

  const mutualList = [];
  for (const un of currFollowersSet) {
    if (currFollowingSet.has(un)) {
      mutualList.push(currFollowersMap.get(un));
    }
  }

  // 2. Verified & Ghost accounts
  const verifiedFollowersList = [];
  const ghostFollowersList = [];
  for (const u of currFollowersMap.values()) {
    if (u.is_verified) verifiedFollowersList.push(u);
    if (_isGhostUser(u)) ghostFollowersList.push(u);
  }

  // 3. Historical Comparison (Diff with previous snapshot)
  const isBaseline = !previousSnapshot;
  let newFollowersList = [];
  let lostFollowersList = [];
  let newFollowingList = [];
  let lostFollowingList = [];

  if (previousSnapshot) {
    const prevFollowersMap = _usersToMap(previousSnapshot.followers);
    const prevFollowingMap = _usersToMap(previousSnapshot.following);

    const prevFollowersSet = new Set(prevFollowersMap.keys());
    const prevFollowingSet = new Set(prevFollowingMap.keys());

    // New followers (in current, but not in previous)
    for (const un of currFollowersSet) {
      if (!prevFollowersSet.has(un)) {
        newFollowersList.push(currFollowersMap.get(un));
      }
    }

    // Lost followers (in previous, but not in current -> UNFOLLOWS)
    for (const un of prevFollowersSet) {
      if (!currFollowersSet.has(un)) {
        lostFollowersList.push(prevFollowersMap.get(un));
      }
    }

    // New following
    for (const un of currFollowingSet) {
      if (!prevFollowingSet.has(un)) {
        newFollowingList.push(currFollowingMap.get(un));
      }
    }

    // Lost following
    for (const un of prevFollowingSet) {
      if (!currFollowingSet.has(un)) {
        lostFollowingList.push(prevFollowingMap.get(un));
      }
    }
  }

  // Alphabetical sort helper
  const sortByName = (a, b) => (a.username || "").localeCompare(b.username || "");

  newFollowersList.sort(sortByName);
  lostFollowersList.sort(sortByName);
  newFollowingList.sort(sortByName);
  lostFollowingList.sort(sortByName);
  notFollowingBackList.sort(sortByName);
  fansList.sort(sortByName);
  mutualList.sort(sortByName);
  verifiedFollowersList.sort(sortByName);
  ghostFollowersList.sort(sortByName);

  return {
    is_baseline: isBaseline,
    current_snapshot_id: currentSnapshot.id,
    previous_snapshot_id: previousSnapshot ? previousSnapshot.id : null,
    counts: {
      total_followers: currFollowersSet.size,
      total_following: currFollowingSet.size,
      new_followers_count: newFollowersList.length,
      lost_followers_count: lostFollowersList.length,
      new_following_count: newFollowingList.length,
      lost_following_count: lostFollowingList.length,
      not_following_back_count: notFollowingBackList.length,
      fans_count: fansList.length,
      mutual_count: mutualList.length,
      verified_followers_count: verifiedFollowersList.length,
      ghost_followers_count: ghostFollowersList.length
    },
    diffs: {
      new_followers: newFollowersList,
      lost_followers: lostFollowersList,
      new_following: newFollowingList,
      lost_following: lostFollowingList,
      not_following_back: notFollowingBackList,
      fans: fansList,
      mutual: mutualList,
      verified_followers: verifiedFollowersList,
      ghost_followers: ghostFollowersList
    }
  };
}

window.InSnitchDiff = {
  calculateDiff
};
