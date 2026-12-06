import os
from pathlib import Path
from dotenv import load_dotenv

# Base paths
BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)

# Load environment variables
load_dotenv(BASE_DIR / ".env")

# Settings
DATABASE_PATH = os.getenv("DATABASE_PATH", str(DATA_DIR / "instagram_tracker.db"))
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
PORT = int(os.getenv("PORT", "8000"))
HOST = os.getenv("HOST", "127.0.0.1")
MOCK_MODE_DEFAULT = os.getenv("MOCK_MODE_DEFAULT", "false").lower() in ("true", "1", "yes")
INSTAGRAM_SESSION_USER = os.getenv("INSTAGRAM_SESSION_USER", "")
INSTAGRAM_SESSION_COOKIE = os.getenv("INSTAGRAM_SESSION_COOKIE", "")

# Sincronizacao com a Muse (assistente): a Muse le data/muse_snapshot.json
# no GitHub nas varreduras das 09h e 19h. O token fica SO no .env local
# (nunca commitado) e so e usado quando MUSE_SYNC_ENABLED=true ou quando
# o usuario ativa o sync nas Configuracoes do dashboard.
GITHUB_TOKEN = os.getenv("GITHUB_TOKEN", "")
GITHUB_REPO = os.getenv("GITHUB_REPO", "LuizAppelt/InSnitch")
MUSE_SYNC_ENABLED = os.getenv("MUSE_SYNC_ENABLED", "false").lower() in ("true", "1", "yes")

