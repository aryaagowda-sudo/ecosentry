import os
from typing import Any
from fastapi import Header, HTTPException
from database.supabase_client import get_supabase_client


def _extract_role(user: Any) -> str:
    app_meta = getattr(user, "app_metadata", None) or {}
    user_meta = getattr(user, "user_metadata", None) or {}

    if isinstance(app_meta, dict) and app_meta.get("role"):
        return str(app_meta["role"]).upper().strip()
    if isinstance(user_meta, dict) and user_meta.get("role"):
        return str(user_meta["role"]).upper().strip()

    # Optional: allow explicit admin email allowlist via env if configured
    admin_emails = {
        e.strip().lower()
        for e in os.getenv("ADMIN_EMAILS", "").split(",")
        if e.strip()
    }
    email = (getattr(user, "email", None) or "").strip().lower()
    if email and email in admin_emails:
        return "RANGER"

    return "GUEST"


def require_ranger_admin(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """Verify Supabase JWT from Authorization header and enforce RANGER/ADMIN role."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer authentication token")

    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Empty authentication token")

    try:
        supabase = get_supabase_client()
        user_resp = supabase.auth.get_user(token)
        user = getattr(user_resp, "user", None)
        if not user:
            raise HTTPException(status_code=401, detail="Invalid or expired session token")

        role = _extract_role(user)
        if role != "RANGER":
            # Check profiles table as fallback (mirrors frontend verifyRoleWithBackend)
            try:
                prof = (
                    supabase.table("profiles")
                    .select("role")
                    .eq("id", user.id)
                    .maybe_single()
                    .execute()
                )
                if prof.data and str(prof.data.get("role", "")).upper().strip() == "RANGER":
                    role = "RANGER"
            except Exception:
                pass

        if role != "RANGER":
            raise HTTPException(
                status_code=403,
                detail="Admin dashboard requires an authenticated Ranger account",
            )

        return {
            "id": user.id,
            "email": getattr(user, "email", None),
            "role": role,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=401, detail=f"Authentication verification failed: {exc}") from exc
