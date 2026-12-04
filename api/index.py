from pathlib import Path
import sys

AI_BACKEND_DIR = Path(__file__).resolve().parent.parent / "ai-backend"
if str(AI_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(AI_BACKEND_DIR))

from main import app  # noqa: E402, F401
