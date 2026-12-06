import unittest
from unittest.mock import MagicMock, patch

from src.muse_snapshot import (
    build_muse_snapshot,
    diff_muse_snapshots,
    normalize_followers,
)
from src.muse_sync import push_muse_snapshot_to_github


class TestMuseSnapshot(unittest.TestCase):
    def test_format_fields(self):
        snap = build_muse_snapshot(
            "luiz.appelt",
            [{"username": "ana", "full_name": "Ana"}],
            source="insnitch-extension",
            checked_at="2026-12-06T12:00:00-03:00",
            profile_follower_count=672,
        )
        self.assertEqual(snap["account"], "luiz.appelt")
        self.assertEqual(snap["source"], "insnitch-extension")
        self.assertEqual(snap["count"], 1)
        self.assertEqual(snap["profile_follower_count"], 672)
        self.assertEqual(
            snap["followers"][0]["profile_url"], "https://www.instagram.com/ana/"
        )
        self.assertEqual(snap["followers"][0]["full_name"], "Ana")

    def test_dixx_docaju_and_dixx_docaju_are_different_accounts(self):
        # Caso real (@luiz.appelt): dixx.docaju ("rei das novinha") e
        # dixx_docaju ("fiorentin") sao DUAS contas. Dedup por username
        # exato nunca pode fundi-las.
        snap = build_muse_snapshot(
            "luiz.appelt",
            [
                {"username": "dixx.docaju", "full_name": "rei das novinha"},
                {"username": "dixx_docaju", "full_name": "fiorentin"},
                {"username": "dixx.docaju", "full_name": "rei das novinha"},
            ],
        )
        self.assertEqual(snap["count"], 2)
        usernames = [u["username"] for u in snap["followers"]]
        self.assertIn("dixx.docaju", usernames)
        self.assertIn("dixx_docaju", usernames)

    def test_normalize_dedup_exact_only_and_sorts(self):
        users = normalize_followers(
            [
                {"username": " Bob ", "full_name": ""},
                {"username": "bob", "full_name": "Bob"},
                {"username": "ana", "full_name": None},
            ]
        )
        self.assertEqual([u["username"] for u in users], ["ana", "bob"])
        self.assertIsNone(users[0]["full_name"])

    def test_diff_lost_and_new(self):
        previous = build_muse_snapshot(
            "luiz.appelt",
            [{"username": "a"}, {"username": "b"}, {"username": "c"}],
        )
        current = build_muse_snapshot(
            "luiz.appelt",
            [{"username": "b"}, {"username": "c"}, {"username": "d"}],
        )
        diff = diff_muse_snapshots(previous, current)
        self.assertFalse(diff["is_baseline"])
        self.assertEqual([u["username"] for u in diff["lost_followers"]], ["a"])
        self.assertEqual([u["username"] for u in diff["new_followers"]], ["d"])

    def test_diff_baseline_has_no_lost(self):
        current = build_muse_snapshot("luiz.appelt", [{"username": "a"}])
        diff = diff_muse_snapshots(None, current)
        self.assertTrue(diff["is_baseline"])
        self.assertEqual(diff["lost_followers"], [])

    def test_push_requires_token(self):
        snap = build_muse_snapshot("luiz.appelt", [])
        with self.assertRaises(ValueError):
            push_muse_snapshot_to_github(snap, token="")

    @patch("src.muse_sync.requests")
    def test_push_creates_file_when_missing_then_puts_with_sha(self, mock_requests):
        # GET 404 (arquivo ainda nao existe) -> PUT sem sha.
        get_resp = MagicMock(status_code=404)
        put_resp = MagicMock(status_code=201)
        put_resp.json.return_value = {
            "content": {"sha": "abc123", "html_url": "https://github.com/x/y/blob/main/data/muse_snapshot.json"}
        }
        mock_requests.get.return_value = get_resp
        mock_requests.put.return_value = put_resp

        snap = build_muse_snapshot("luiz.appelt", [{"username": "a"}])
        result = push_muse_snapshot_to_github(snap, token="ghp_falso")
        self.assertTrue(result["updated"])
        self.assertEqual(result["sha"], "abc123")
        put_kwargs = mock_requests.put.call_args.kwargs
        self.assertNotIn("sha", put_kwargs["json"])

    @patch("src.muse_sync.requests")
    def test_push_updates_existing_file_with_sha(self, mock_requests):
        get_resp = MagicMock(status_code=200)
        get_resp.json.return_value = {"sha": "oldsha"}
        put_resp = MagicMock(status_code=200)
        put_resp.json.return_value = {"content": {"sha": "newsha", "html_url": "https://example.invalid"}}
        mock_requests.get.return_value = get_resp
        mock_requests.put.return_value = put_resp

        snap = build_muse_snapshot("luiz.appelt", [{"username": "a"}])
        result = push_muse_snapshot_to_github(snap, token="ghp_falso")
        self.assertEqual(result["sha"], "newsha")
        put_kwargs = mock_requests.put.call_args.kwargs
        self.assertEqual(put_kwargs["json"]["sha"], "oldsha")

    @patch("src.muse_sync.requests")
    def test_push_401_gives_clear_error_without_token(self, mock_requests):
        get_resp = MagicMock(status_code=404)
        put_resp = MagicMock(status_code=401, text="Bad credentials")
        mock_requests.get.return_value = get_resp
        mock_requests.put.return_value = put_resp

        snap = build_muse_snapshot("luiz.appelt", [{"username": "a"}])
        with self.assertRaises(RuntimeError) as ctx:
            push_muse_snapshot_to_github(snap, token="ghp_falso")
        self.assertIn("GitHub recusou o token", str(ctx.exception))
        self.assertNotIn("ghp_falso", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
