from typing import Any
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from admin.auth import require_ranger_admin
from admin.integrations import (
    get_analytics_summary,
    get_uptime_status,
    get_vercel_deployments,
    get_vercel_resources,
    get_vitals_summary,
    record_telemetry_event,
    run_live_probe,
)
from admin.security import security_manager, security_middleware
from ranger.assistant import ask_ranger_assistant, clear_assistant_cache
from ranger.retrieval import clear_retrieval_cache

app = FastAPI(title="EcoSentry AI Ranger Assistant")

app.middleware("http")(security_middleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://ecosentry-topaz.vercel.app",
    ],
    allow_origin_regex=r"https://ecosentry.*\.vercel\.app|http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1)
    conversation_id: str | None = None
    history: list[ChatMessage] = []


@app.get("/api/health")
def health():
    return {"status": "running"}


@app.post("/api/cache/invalidate")
def invalidate_cache():
    clear_retrieval_cache()
    clear_assistant_cache()
    return {"status": "cache_cleared"}


@app.post("/api/assistant/chat")
def chat(request: ChatRequest):
    try:
        history_dicts = [m.model_dump() for m in request.history]
        result = ask_ranger_assistant(
            message=request.message,
            history=history_dicts,
        )
        return {
            "reply": result["reply"],
            "incident_ids": result.get("incident_ids", []),
            "conversation_id": request.conversation_id,
            "status": "success",
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class SecurityUpdateRequest(BaseModel):
    enforce_mode: bool | None = None
    block_bots: bool | None = None
    rate_limits: dict[str, dict[str, int]] | None = None
    block_ip: str | None = None
    block_reason: str = "Manual block"
    unblock_ip: str | None = None


class UptimeProbeRequest(BaseModel):
    url: str = Field(default="https://ecosentry-topaz.vercel.app/api/health")


@app.post("/api/telemetry/collect")
async def collect_telemetry(request: Request):
    try:
        payload: dict[str, Any] = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid telemetry JSON payload")
    return record_telemetry_event(payload, request)


@app.get("/api/admin/overview")
def admin_overview(
    range: str = Query(default="7d", pattern="^(24h|7d|30d)$"),
    _admin: dict[str, Any] = Depends(require_ranger_admin),
):
    return {
        "analytics": get_analytics_summary(range),
        "vitals": get_vitals_summary(),
        "api_metrics": security_manager.get_api_metrics(),
        "security": security_manager.get_security_state(),
        "uptime": get_uptime_status(),
    }


@app.get("/api/admin/analytics")
def admin_analytics(
    range: str = Query(default="7d", pattern="^(24h|7d|30d)$"),
    _admin: dict[str, Any] = Depends(require_ranger_admin),
):
    return get_analytics_summary(range)


@app.get("/api/admin/vitals")
def admin_vitals(_admin: dict[str, Any] = Depends(require_ranger_admin)):
    return get_vitals_summary()


@app.get("/api/admin/security")
def admin_security(_admin: dict[str, Any] = Depends(require_ranger_admin)):
    return security_manager.get_security_state()


@app.post("/api/admin/security")
def admin_security_update(
    body: SecurityUpdateRequest,
    _admin: dict[str, Any] = Depends(require_ranger_admin),
):
    return security_manager.update_config(
        enforce_mode=body.enforce_mode,
        block_bots=body.block_bots,
        rate_limits=body.rate_limits,
        block_ip=body.block_ip,
        block_reason=body.block_reason,
        unblock_ip=body.unblock_ip,
    )


@app.get("/api/admin/api-metrics")
def admin_api_metrics(_admin: dict[str, Any] = Depends(require_ranger_admin)):
    return security_manager.get_api_metrics()


@app.get("/api/admin/vercel/deployments")
def admin_vercel_deployments(
    limit: int = Query(default=15, ge=1, le=50),
    _admin: dict[str, Any] = Depends(require_ranger_admin),
):
    return get_vercel_deployments(limit=limit)


@app.get("/api/admin/vercel/resources")
def admin_vercel_resources(_admin: dict[str, Any] = Depends(require_ranger_admin)):
    return get_vercel_resources()


@app.get("/api/admin/uptime")
def admin_uptime(_admin: dict[str, Any] = Depends(require_ranger_admin)):
    return get_uptime_status()


@app.post("/api/admin/uptime/probe")
def admin_uptime_probe(
    body: UptimeProbeRequest,
    _admin: dict[str, Any] = Depends(require_ranger_admin),
):
    url = body.url.strip()
    if not (url.startswith("https://") or url.startswith("http://")):
        raise HTTPException(status_code=400, detail="URL must start with http:// or https://")
    return run_live_probe(url)