"""Snapshot no formato que a Muse (assistente) le.

Formato (estavel, nao mudar campos sem avisar a Muse):
    {
      "checked_at": "2026-12-06T12:00:00-03:00",  # ISO 8601 com fuso
      "account": "luiz.appelt",
      "source": "insnitch-extension",  # ou "insnitch-backend"
      "count": 673,
      "profile_follower_count": 672,  # contador do perfil, se conhecido
      "followers": [
        {"username": "...", "full_name": "... ou null",
         "profile_url": "https://www.instagram.com/<username>/"}
      ],
    }

A Muse le esse arquivo em ``data/muse_snapshot.json`` no repo, nas
varreduras das 09h e 19h, compara com o snapshot anterior dela e avisa
no chat quem sumiu (unfollow / provavel bloqueio) com o link do perfil.

Dedup: SOMENTE por username exato (lowercase, sem espacos). Nunca
deduplicar por nome parecido ou por "parece igual": ``dixx.docaju``
("rei das novinha") e ``dixx_docaju`` ("fiorentin") sao DUAS contas
diferentes e as duas precisam estar na lista. O mesmo vale para
``dixx.da.zamboni`` vs ``dixx_dani_r`` etc.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

MUSE_SNAPSHOT_PATH = "data/muse_snapshot.json"
MUSE_SNAPSHOT_REPO = "LuizAppelt/InSnitch"


def profile_url(username: str) -> str:
    return f"https://www.instagram.com/{username.strip().lower()}/"


def normalize_followers(followers: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Dedup por username exato + ordena. Preserva dixx.docaju/dixx_docaju."""
    seen: set[str] = set()
    out: List[Dict[str, Any]] = []
    for user in followers or []:
        username = str((user or {}).get("username") or "").strip().lower()
        if not username or username in seen:
            continue
        seen.add(username)
        full_name = (user or {}).get("full_name") or None
        out.append(
            {
                "username": username,
                "full_name": full_name if full_name else None,
                "profile_url": profile_url(username),
            }
        )
    out.sort(key=lambda u: u["username"])
    return out


def build_muse_snapshot(
    account: str,
    followers: List[Dict[str, Any]],
    source: str = "insnitch-extension",
    checked_at: Optional[str] = None,
    profile_follower_count: Optional[int] = None,
) -> Dict[str, Any]:
    """Constroi o snapshot no formato consumido pela Muse."""
    normalized = normalize_followers(followers)
    return {
        "checked_at": checked_at
        or datetime.now(timezone.utc).isoformat(),
        "account": str(account or "").strip().lower().lstrip("@"),
        "source": source,
        "count": len(normalized),
        "profile_follower_count": profile_follower_count,
        "followers": normalized,
    }


def diff_muse_snapshots(
    previous: Optional[Dict[str, Any]], current: Dict[str, Any]
) -> Dict[str, Any]:
    """Compara dois snapshots no formato Muse.

    Retorna quem sumiu (lost) e quem chegou (new), com full_name e
    profile_url vindos do snapshot onde a conta ainda existia / existe.
    Se ``previous`` for None, e baseline: nada e considerado perdido.
    """
    current_users = {u["username"]: u for u in (current or {}).get("followers", [])}
    previous_users = {u["username"]: u for u in (previous or {}).get("followers", [])}
    lost = [previous_users[u] for u in sorted(set(previous_users) - set(current_users))]
    new = [current_users[u] for u in sorted(set(current_users) - set(previous_users))]
    return {
        "is_baseline": previous is None,
        "previous_count": len(previous_users),
        "current_count": len(current_users),
        "lost_followers": lost,
        "new_followers": new,
        "lost_count": len(lost),
        "new_count": len(new),
    }
