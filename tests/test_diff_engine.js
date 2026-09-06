const fs = require("fs");
const window = {};
global.window = window;

const code = fs.readFileSync("extension/js/diffEngine.js", "utf8");
eval(code);

const snap1 = {
  id: 1,
  followers: [
    { username: "userA" },
    { username: "userB" },
    { username: "userC" }
  ],
  following: [
    { username: "userB" },
    { username: "userD" }
  ]
};

const snap2 = {
  id: 2,
  followers: [
    { username: "userA" },
    { username: "userD" } // userB and userC unfollowed; userD is new follower
  ],
  following: [
    { username: "userB" },
    { username: "userE" } // userD was unfollowed; userE is new following
  ]
};

const diff = window.InSnitchDiff.calculateDiff(snap2, snap1);
console.log("Counts:", JSON.stringify(diff.counts, null, 2));
console.log("New followers (should be userD):", diff.diffs.new_followers.map(u => u.username));
console.log("Lost followers (should be userB, userC):", diff.diffs.lost_followers.map(u => u.username));
console.log("Not following back (should be userB, userE):", diff.diffs.not_following_back.map(u => u.username));
console.log("Fans (should be userA, userD):", diff.diffs.fans.map(u => u.username));
console.log("Mutual (should be none):", diff.diffs.mutual.map(u => u.username));

if (diff.counts.new_followers_count === 1 && 
    diff.counts.lost_followers_count === 2 && 
    diff.counts.not_following_back_count === 2) {
  console.log("SUCCESS: All assertions passed!");
} else {
  console.error("FAIL: Diff calculations mismatch!");
  process.exit(1);
}
