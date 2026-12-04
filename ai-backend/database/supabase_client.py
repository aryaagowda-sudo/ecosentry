import os
from functools import lru_cache
from pathlib import Path
from dotenv import load_dotenv
from supabase import Client, create_client

# Load ai-backend/.env reliably regardless of current working directory
env_path = Path(__file__).resolve().parent.parent / ".env"
load_dotenv(env_path, override=True)


@lru_cache(maxsize=1)
def get_supabase_client() -> Client:
    url = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

    if not url or not key:
        raise RuntimeError(
            "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in ai-backend/.env"
        )
    return create_client(url, key)
