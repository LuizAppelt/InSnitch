"""Envio do snapshot da Muse para o GitHub (ponte extensao -> Muse).

A Muse roda na nuvem e nao alcanca ``localhost:8000``, e nao expoe
webhook publico. A ponte e o proprio repositorio: este modulo faz
``PUT /repos/{owner}/{repo}/contents/data/muse_snapshot.json`` na
GitHub Contents API, com um token que o usuario cria e guarda SO
localmente (``.env`` / configuracao do dashboard / opcoes da extensao).
Nunca hardcodar token, nunca commitar token, nunca logar token.

O token precisa ser um fine-grained Personal Access Token com acesso
somente ao repositorio InSnitch e permissao ``Contents: Read and write``.
Sem token, ou com token sem essa permissao, o sync falha com mensagem
clara e o dashboard local continua funcionando normalmente.
"""
from __future__ import annotations

import base64
import json
from typing import Any, Dict, Optional

import requests

from src.muse_snapshot import MUSE_SNAPSHOT_PATH

GITHUB_API = "https://api.github.com"
DEFAULT_REPO = "LuizAppelt/InSnitch"


def _headers(token: str) -> Dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
    }


def _parse_repo(repo: str) -> tuple[str, str]:
    owner, _, name = str(repo or DEFAULT_REPO).strip().partition("/")
    if not owner or not name:
        raise ValueError("Repositorio GitHub invalido. Use o formato 'dono/repo'.")
    return owner, name


def push_muse_snapshot_to_github(
    snapshot: Dict[str, Any],
    token: str,
    repo: str = DEFAULT_REPO,
    path: str = MUSE_SNAPSHOT_PATH,
    branch: str = "main",
    timeout: int = 30,
) -> Dict[str, Any]:
    """Envia (cria ou atualiza) o snapshot em ``path`` no ``repo``.

    Retorna {"updated": True, "sha": ..., "url": ..., "path": ...}.
    Levanta RuntimeError com mensagem legivel em 401/403/404/422 etc.
    O token nunca aparece na mensagem de erro nem em logs.
    """
    if not token or not str(token).strip():
        raise ValueError(
            "Sincronizar com a Muse precisa de um GitHub token. "
            "Crie um fine-grained token (somente InSnitch, Contents: Read and write) "
            "e informe em GITHUB_TOKEN no .env ou nas Configuracoes do dashboard."
        )
    owner, name = _parse_repo(repo)
    url = f"{GITHUB_API}/repos/{owner}/{name}/contents/{path}"
    headers = _headers(str(token).strip())
    content_b64 = base64.b64encode(
        json.dumps(snapshot, ensure_ascii=False, indent=2).encode("utf-8")
    ).decode("ascii")

    # 1. Buscar o SHA atual, se o arquivo ja existir (PUT exige o SHA).
    sha: Optional[str] = None
    try:
        existing = requests.get(
            url, headers=headers, params={"ref": branch}, timeout=timeout
        )
        if existing.status_code == 200:
            sha = existing.json().get("sha")
        elif existing.status_code not in (404,):
            raise RuntimeError(
                f"GitHub respondeu HTTP {existing.status_code} ao ler {path}. "
                "Confira o token e a permissao Contents no repositorio."
            )
    except requests.RequestException as exc:
        raise RuntimeError(f"Falha de rede ao falar com o GitHub: {exc}") from exc

    # 2. Criar / atualizar o arquivo.
    payload: Dict[str, Any] = {
        "message": f"chore: atualizar snapshot de seguidores para a Muse ({snapshot.get('count', 0)} seguidores)",
        "content": content_b64,
        "branch": branch,
    }
    if sha:
        payload["sha"] = sha
    try:
        resp = requests.put(url, headers=headers, json=payload, timeout=timeout)
    except requests.RequestException as exc:
        raise RuntimeError(f"Falha de rede ao enviar para o GitHub: {exc}") from exc

    if resp.status_code in (200, 201):
        data = resp.json()
        return {
            "updated": True,
            "sha": (data.get("content") or {}).get("sha"),
            "url": (data.get("content") or {}).get("html_url")
            or f"https://github.com/{owner}/{name}/blob/{branch}/{path}",
            "path": path,
            "branch": branch,
        }
    if resp.status_code in (401, 403):
        raise RuntimeError(
            "GitHub recusou o token (HTTP "
            f"{resp.status_code}). Confira se o token esta valido, se nao expirou "
            "e se tem acesso ao repositorio InSnitch com Contents: Read and write."
        )
    raise RuntimeError(
        f"GitHub respondeu HTTP {resp.status_code} ao enviar {path}: "
        f"{resp.text[:300]}"
    )
