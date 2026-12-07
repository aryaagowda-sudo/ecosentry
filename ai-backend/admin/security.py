from collections import Counter, defaultdict, deque
from datetime import datetime, timezone
import os
import re
import threading
import time
from typing import Any
from fastapi import Request
from fastapi.responses import JSONResponse

MAX_LOG_ENTRIES = 500
MAX_ALERT_ENTRIES = 200

BOT_UA_RE = re.compile(
    r"(sqlmap|nikto|masscan|nmap|zgrab|dirbuster|gobuster|wpscan|acunetix|nessus|python-requests|curl/|wget/|scrapy|httpclient)",
    re.IGNORECASE,
)

SUSPICIOUS_PATTERNS = [
    ("path_traversal", re.compile(r"(\.\./|\.\.\\|%2e%2e)", re.IGNORECASE)),
    ("sql_injection", re.compile(r"(\bunion\b.*\bselect\b|\bor\b\s+1\s*=\s*1|;\s*drop\s+table)", re.IGNORECASE)),
    ("xss_probe", re.compile(r"(<script|javascript:|onerror\s*=|onload\s*=)", re.IGNORECASE)),
    ("secret_probe", re.compile(r"(/\.env|/\.git|/wp-login|/wp-admin|/phpmyadmin|/config\.php)", re.IGNORECASE)),
]


def _mask_ip(ip: str) -> str:
    if not ip:
        return "unknown"
    if "." in ip:
        parts = ip.split(".")
        if len(parts) == 4:
            return f"{parts[0]}.{parts[1]}.{parts[2]}.x"
    if ":" in ip:
        parts = ip.split(":")
        return ":".join(parts[:3]) + ":xxxx"
    return ip


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for") or request.headers.get("x-real-ip")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


class SecurityManager:
    """In-memory sliding-window rate limiter, suspicious-request detector, and API telemetry."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        # Default to monitoring/logging mode so legitimate visitors are never blocked unexpectedly
        self.enforce_mode: bool = os.getenv("SECURITY_ENFORCE_MODE", "false").lower() == "true"
        self.block_bots: bool = os.getenv("SECURITY_BLOCK_BOTS", "false").lower() == "true"
        self.rate_limits: dict[str, dict[str, int]] = {
            "/api/assistant/chat": {"limit": int(os.getenv("RATE_LIMIT_CHAT_PER_MIN", "20")), "window_sec": 60},
            "/api/cache/invalidate": {"limit": int(os.getenv("RATE_LIMIT_CACHE_PER_MIN", "10")), "window_sec": 60},
            "/api/telemetry/collect": {"limit": int(os.getenv("RATE_LIMIT_TELEMETRY_PER_MIN", "120")), "window_sec": 60},
            "default": {"limit": int(os.getenv("RATE_LIMIT_DEFAULT_PER_MIN", "60")), "window_sec": 60},
        }
        self.blocked_ips: dict[str, str] = {}
        self.allowlisted_ips: set[str] = set()
        self._windows: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self.request_logs: deque[dict[str, Any]] = deque(maxlen=MAX_LOG_ENTRIES)
        self.security_events: deque[dict[str, Any]] = deque(maxlen=MAX_ALERT_ENTRIES)
        self.started_at: str = datetime.now(timezone.utc).isoformat()

    def _rule_for_path(self, path: str) -> tuple[str, dict[str, int]]:
        for prefix, cfg in self.rate_limits.items():
            if prefix != "default" and path.startswith(prefix):
                return prefix, cfg
        return "default", self.rate_limits["default"]

    def check_request(self, request: Request) -> tuple[bool, int | None, str | None, list[str]]:
        """Evaluate IP blocklist, bot UA, suspicious patterns, and rate limit."""
        ip = get_client_ip(request)
        path = request.url.path
        query = request.url.query or ""
        ua = request.headers.get("user-agent", "")
        flags: list[str] = []

        with self._lock:
            if ip in self.allowlisted_ips:
                return True, None, None, ["allowlisted"]

            if ip in self.blocked_ips:
                self._record_security_event("ip_blocked", ip, path, ua, f"Blocked IP: {self.blocked_ips[ip]}", blocked=True)
                return False, 403, "Access denied by IP policy", ["ip_blocked"]

            # Bot user-agent check
            if ua and BOT_UA_RE.search(ua):
                flags.append("bot_user_agent")
                self._record_security_event("bot_detected", ip, path, ua, "Automated/scanner user-agent detected", blocked=self.enforce_mode and self.block_bots)
                if self.enforce_mode and self.block_bots:
                    return False, 403, "Automated client blocked by security policy", flags

            # Suspicious payload/path check
            full_target = f"{path}?{query}" if query else path
            for label, pattern in SUSPICIOUS_PATTERNS:
                if pattern.search(full_target):
                    flags.append(label)
                    self._record_security_event(label, ip, path, ua, f"Suspicious pattern matched: {label}", blocked=self.enforce_mode)
                    if self.enforce_mode:
                        return False, 403, f"Request blocked ({label})", flags

            # Sliding-window rate limiting
            rule_key, cfg = self._rule_for_path(path)
            now = time.time()
            win_key = (ip, rule_key)
            dq = self._windows[win_key]
            cutoff = now - cfg["window_sec"]
            while dq and dq[0] < cutoff:
                dq.popleft()
            dq.append(now)

            if len(dq) > cfg["limit"]:
                flags.append("rate_limit_exceeded")
                self._record_security_event(
                    "rate_limit",
                    ip,
                    path,
                    ua,
                    f"Rate limit exceeded on {rule_key}: {len(dq)}/{cfg['limit']} in {cfg['window_sec']}s",
                    blocked=self.enforce_mode,
                )
                if self.enforce_mode:
                    return False, 429, "Rate limit exceeded. Please slow down.", flags

        return True, None, None, flags

    def _record_security_event(
        self,
        event_type: str,
        ip: str,
        path: str,
        user_agent: str,
        detail: str,
        blocked: bool,
    ) -> None:
        self.security_events.appendleft(
            {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "type": event_type,
                "ip_masked": _mask_ip(ip),
                "path": path,
                "user_agent": user_agent[:120],
                "detail": detail,
                "action": "blocked" if blocked else "logged",
            }
        )

    def log_request(
        self,
        request: Request,
        status_code: int,
        latency_ms: float,
        flags: list[str] | None = None,
    ) -> None:
        ip = get_client_ip(request)
        entry = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "method": request.method,
            "path": request.url.path,
            "status": status_code,
            "latency_ms": round(latency_ms, 2),
            "ip_masked": _mask_ip(ip),
            "country": request.headers.get("x-vercel-ip-country") or None,
            "city": request.headers.get("x-vercel-ip-city") or None,
            "flags": flags or [],
        }
        with self._lock:
            self.request_logs.appendleft(entry)

    def get_api_metrics(self) -> dict[str, Any]:
        with self._lock:
            logs = list(self.request_logs)

        total = len(logs)
        errors_4xx = sum(1 for r in logs if 400 <= r["status"] < 500)
        errors_5xx = sum(1 for r in logs if r["status"] >= 500)
        latencies = sorted(r["latency_ms"] for r in logs)
        avg_lat = round(sum(latencies) / total, 2) if total else 0.0
        p95_lat = latencies[int(0.95 * (total - 1))] if total else 0.0

        by_endpoint: dict[str, dict[str, Any]] = {}
        for r in logs:
            ep = r["path"]
            bucket = by_endpoint.setdefault(
                ep, {"path": ep, "count": 0, "errors": 0, "latencies": []}
            )
            bucket["count"] += 1
            if r["status"] >= 400:
                bucket["errors"] += 1
            bucket["latencies"].append(r["latency_ms"])

        endpoints_summary = []
        for ep, b in sorted(by_endpoint.items(), key=lambda item: item[1]["count"], reverse=True):
            lats = sorted(b["latencies"])
            endpoints_summary.append(
                {
                    "path": ep,
                    "requests": b["count"],
                    "errors": b["errors"],
                    "avg_latency_ms": round(sum(lats) / len(lats), 2),
                    "p95_latency_ms": lats[int(0.95 * (len(lats) - 1))],
                }
            )

        return {
            "since": self.started_at,
            "total_requests": total,
            "errors_4xx": errors_4xx,
            "errors_5xx": errors_5xx,
            "error_rate_pct": round(((errors_4xx + errors_5xx) / total) * 100, 2) if total else 0.0,
            "avg_latency_ms": avg_lat,
            "p95_latency_ms": p95_lat,
            "endpoints": endpoints_summary,
            "recent_requests": logs[:50],
        }

    def get_security_state(self) -> dict[str, Any]:
        with self._lock:
            events = list(self.security_events)
            event_counts = Counter(e["type"] for e in events)
            return {
                "enforce_mode": self.enforce_mode,
                "block_bots": self.block_bots,
                "rate_limits": self.rate_limits,
                "blocked_ips": [{"ip": ip, "reason": reason} for ip, reason in self.blocked_ips.items()],
                "allowlisted_ips": sorted(self.allowlisted_ips),
                "event_counts": dict(event_counts),
                "recent_events": events[:50],
            }

    def update_config(
        self,
        enforce_mode: bool | None = None,
        block_bots: bool | None = None,
        rate_limits: dict[str, dict[str, int]] | None = None,
        block_ip: str | None = None,
        block_reason: str = "Manual block",
        unblock_ip: str | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            if enforce_mode is not None:
                self.enforce_mode = bool(enforce_mode)
            if block_bots is not None:
                self.block_bots = bool(block_bots)
            if rate_limits:
                for key, cfg in rate_limits.items():
                    if isinstance(cfg, dict) and "limit" in cfg and "window_sec" in cfg:
                        self.rate_limits[key] = {
                            "limit": max(1, int(cfg["limit"])),
                            "window_sec": max(5, int(cfg["window_sec"])),
                        }
            if block_ip:
                self.blocked_ips[block_ip.strip()] = block_reason
            if unblock_ip:
                self.blocked_ips.pop(unblock_ip.strip(), None)
        return self.get_security_state()


security_manager = SecurityManager()


async def security_middleware(request: Request, call_next):
    # Always allow CORS preflight
    if request.method == "OPTIONS":
        return await call_next(request)

    start = time.perf_counter()
    allowed, status_code, detail, flags = security_manager.check_request(request)
    if not allowed and status_code:
        latency_ms = (time.perf_counter() - start) * 1000.0
        security_manager.log_request(request, status_code, latency_ms, flags)
        return JSONResponse(status_code=status_code, content={"detail": detail})

    response = await call_next(request)
    latency_ms = (time.perf_counter() - start) * 1000.0
    security_manager.log_request(request, response.status_code, latency_ms, flags)
    return response
