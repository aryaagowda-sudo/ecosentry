from collections import Counter, defaultdict, deque
from datetime import datetime, timedelta, timezone
import json
import os
import threading
import time
from typing import Any
import urllib.error
import urllib.parse
import urllib.request
from fastapi import Request

CACHE_TTL_SECONDS = 60.0
_cache_lock = threading.Lock()
_api_cache: dict[str, tuple[float, Any]] = {}

_telemetry_lock = threading.Lock()
_page_views: deque[dict[str, Any]] = deque(maxlen=2000)
_web_vitals: deque[dict[str, Any]] = deque(maxlen=1000)
_uptime_probes: deque[dict[str, Any]] = deque(maxlen=100)


def _get_cached(key: str) -> tuple[bool, Any]:
    now = time.monotonic()
    with _cache_lock:
        entry = _api_cache.get(key)
        if not entry:
            return False, None
        expires_at, data = entry
        if expires_at <= now:
            _api_cache.pop(key, None)
            return False, None
        return True, data


def _set_cached(key: str, data: Any, ttl: float = CACHE_TTL_SECONDS) -> Any:
    with _cache_lock:
        _api_cache[key] = (time.monotonic() + ttl, data)
    return data


def _http_json(
    url: str,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: bytes | None = None,
    timeout: float = 8.0,
) -> tuple[int, Any]:
    req = urllib.request.Request(url, data=body, method=method)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw else {"error": str(err)}
        except Exception:
            parsed = {"error": raw or str(err)}
        return err.code, parsed


def record_telemetry_event(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    """Record a real client-side page view or Web Vital observation."""
    kind = str(payload.get("kind") or "pageview").lower()
    now_iso = datetime.now(timezone.utc).isoformat()
    country = request.headers.get("x-vercel-ip-country") or payload.get("country") or None
    city = request.headers.get("x-vercel-ip-city") or payload.get("city") or None

    if kind == "vital":
        metric = str(payload.get("name") or "").upper()
        value = payload.get("value")
        if metric in {"LCP", "INP", "CLS", "FCP", "TTFB"} and isinstance(value, (int, float)):
            entry = {
                "timestamp": now_iso,
                "name": metric,
                "value": float(value),
                "rating": payload.get("rating") or _rate_vital(metric, float(value)),
                "page": str(payload.get("page") or "/"),
                "device": str(payload.get("device") or "Desktop"),
            }
            with _telemetry_lock:
                _web_vitals.appendleft(entry)
            return {"recorded": True, "kind": "vital"}
        return {"recorded": False, "kind": "vital", "reason": "invalid_metric"}

    entry = {
        "timestamp": now_iso,
        "session_id": str(payload.get("session_id") or "anon"),
        "page": str(payload.get("page") or "/"),
        "referrer": str(payload.get("referrer") or "Direct"),
        "utm_source": payload.get("utm_source") or None,
        "device": str(payload.get("device") or "Desktop"),
        "browser": str(payload.get("browser") or "Unknown"),
        "country": country,
        "city": city,
    }
    with _telemetry_lock:
        _page_views.appendleft(entry)
    return {"recorded": True, "kind": "pageview"}


def _rate_vital(metric: str, value: float) -> str:
    thresholds = {
        "LCP": (2500.0, 4000.0),
        "INP": (200.0, 500.0),
        "CLS": (0.1, 0.25),
        "FCP": (1800.0, 3000.0),
        "TTFB": (800.0, 1800.0),
    }
    good, poor = thresholds.get(metric, (1000.0, 3000.0))
    if value <= good:
        return "good"
    if value <= poor:
        return "needs-improvement"
    return "poor"


def get_analytics_summary(range_key: str = "7d") -> dict[str, Any]:
    days = {"24h": 1, "7d": 7, "30d": 30}.get(range_key, 7)
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)

    with _telemetry_lock:
        all_views = list(_page_views)

    filtered = []
    for v in all_views:
        try:
            dt = datetime.fromisoformat(v["timestamp"])
            if dt >= cutoff:
                filtered.append((dt, v))
        except Exception:
            continue

    total_views = len(filtered)
    unique_sessions = len({v["session_id"] for _, v in filtered})
    pages = Counter(v["page"] for _, v in filtered)
    referrers = Counter(v["utm_source"] or v["referrer"] or "Direct" for _, v in filtered)
    devices = Counter(v["device"] for _, v in filtered)
    browsers = Counter(v["browser"] for _, v in filtered)
    countries = Counter(v["country"] for _, v in filtered if v.get("country"))

    daily_buckets: dict[str, dict[str, Any]] = defaultdict(lambda: {"views": 0, "sessions": set()})
    for dt, v in filtered:
        day_str = dt.strftime("%Y-%m-%d")
        daily_buckets[day_str]["views"] += 1
        daily_buckets[day_str]["sessions"].add(v["session_id"])

    timeline = [
        {
            "date": day,
            "page_views": b["views"],
            "unique_visitors": len(b["sessions"]),
        }
        for day, b in sorted(daily_buckets.items())
    ]

    return {
        "range": range_key,
        "total_page_views": total_views,
        "unique_visitors": unique_sessions,
        "top_pages": [{"page": k, "views": c} for k, c in pages.most_common(10)],
        "traffic_sources": [{"source": k, "visits": c} for k, c in referrers.most_common(10)],
        "devices": [{"name": k, "count": c} for k, c in devices.most_common()],
        "browsers": [{"name": k, "count": c} for k, c in browsers.most_common()],
        "countries": [{"country": k, "count": c} for k, c in countries.most_common(15)],
        "timeline": timeline,
        "data_source": "real_runtime_telemetry",
    }


def get_vitals_summary() -> dict[str, Any]:
    with _telemetry_lock:
        vitals = list(_web_vitals)

    grouped: dict[str, list[float]] = defaultdict(list)
    for item in vitals:
        grouped[item["name"]].append(item["value"])

    metrics_out: dict[str, Any] = {}
    recommendations: list[str] = []

    for name in ["LCP", "INP", "CLS", "FCP", "TTFB"]:
        vals = sorted(grouped.get(name, []))
        if not vals:
            metrics_out[name] = None
            continue
        p75_idx = min(len(vals) - 1, int(0.75 * len(vals)))
        p75_val = round(vals[p75_idx], 3 if name == "CLS" else 1)
        avg_val = round(sum(vals) / len(vals), 3 if name == "CLS" else 1)
        rating = _rate_vital(name, p75_val)
        metrics_out[name] = {
            "p75": p75_val,
            "avg": avg_val,
            "samples": len(vals),
            "rating": rating,
        }
        if rating != "good":
            if name == "LCP":
                recommendations.append(
                    f"LCP p75 is {p75_val}ms ({rating}): consider code-splitting the Three.js 3D bundle with React.lazy()."
                )
            elif name == "INP":
                recommendations.append(
                    f"INP p75 is {p75_val}ms ({rating}): debounce heavy map/filter state updates on user interactions."
                )
            elif name == "CLS":
                recommendations.append(
                    f"CLS p75 is {p75_val} ({rating}): reserve explicit dimensions for async cards and modals."
                )
            elif name == "FCP":
                recommendations.append(
                    f"FCP p75 is {p75_val}ms ({rating}): reduce initial JS bundle size via dynamic imports."
                )
            elif name == "TTFB":
                recommendations.append(
                    f"TTFB p75 is {p75_val}ms ({rating}): check Vercel Edge caching headers and serverless cold starts."
                )

    return {
        "samples_total": len(vitals),
        "metrics": metrics_out,
        "recommendations": recommendations,
        "recent_samples": vitals[:20],
    }


def _vercel_config() -> tuple[str | None, str, str]:
    token = os.getenv("VERCEL_API_TOKEN") or os.getenv("VERCEL_TOKEN")
    project_id = os.getenv("VERCEL_PROJECT_ID") or "prj_g5mNQp4MsAy5iE2JnLMsbFnPdNFR"
    team_id = os.getenv("VERCEL_TEAM_ID") or "team_pVRy8k4M8SAYxty6TyCIcL5A"
    return token, project_id, team_id


def get_vercel_deployments(limit: int = 15) -> dict[str, Any]:
    token, project_id, team_id = _vercel_config()
    if not token:
        return {
            "configured": False,
            "required_env_vars": ["VERCEL_API_TOKEN", "VERCEL_PROJECT_ID", "VERCEL_TEAM_ID"],
            "message": "Set VERCEL_API_TOKEN in Vercel Environment Variables to load live deployment history.",
            "deployments": [],
        }

    cache_key = f"vercel:deployments:{project_id}:{limit}"
    hit, cached = _get_cached(cache_key)
    if hit:
        return cached

    qs = urllib.parse.urlencode({"projectId": project_id, "teamId": team_id, "limit": limit})
    status, data = _http_json(
        f"https://api.vercel.com/v6/deployments?{qs}",
        headers={"Authorization": f"Bearer {token}"},
    )
    if status != 200:
        return {"configured": True, "error": data.get("error", data), "deployments": []}

    items = []
    for d in data.get("deployments", []):
        meta = d.get("meta") or {}
        ready_at = d.get("ready")
        building_at = d.get("buildingAt")
        duration_sec = (
            round((ready_at - building_at) / 1000.0, 1)
            if isinstance(ready_at, (int, float)) and isinstance(building_at, (int, float)) and ready_at >= building_at
            else None
        )
        items.append(
            {
                "id": d.get("uid") or d.get("id"),
                "url": d.get("url"),
                "state": d.get("state") or d.get("readyState"),
                "target": d.get("target") or "preview",
                "created": d.get("created"),
                "duration_sec": duration_sec,
                "branch": meta.get("githubCommitRef"),
                "commit_sha": (meta.get("githubCommitSha") or "")[:7],
                "commit_message": meta.get("githubCommitMessage"),
                "inspector_url": d.get("inspectorUrl"),
            }
        )

    result = {"configured": True, "deployments": items}
    return _set_cached(cache_key, result)


def get_vercel_resources() -> dict[str, Any]:
    token, project_id, team_id = _vercel_config()
    if not token:
        return {
            "configured": False,
            "required_env_vars": ["VERCEL_API_TOKEN", "VERCEL_PROJECT_ID", "VERCEL_TEAM_ID"],
            "message": "Set VERCEL_API_TOKEN in Vercel Environment Variables to load live project and resource data.",
        }

    cache_key = f"vercel:resources:{project_id}"
    hit, cached = _get_cached(cache_key)
    if hit:
        return cached

    qs = urllib.parse.urlencode({"teamId": team_id})
    proj_status, proj_data = _http_json(
        f"https://api.vercel.com/v9/projects/{project_id}?{qs}",
        headers={"Authorization": f"Bearer {token}"},
    )
    fw_status, fw_data = _http_json(
        f"https://api.vercel.com/v1/security/firewall/config/active?projectId={project_id}&{qs}",
        headers={"Authorization": f"Bearer {token}"},
    )

    if proj_status != 200:
        return {"configured": True, "error": proj_data.get("error", proj_data)}

    targets = proj_data.get("targets") or {}
    prod_target = targets.get("production") or {}
    result = {
        "configured": True,
        "project": {
            "id": proj_data.get("id"),
            "name": proj_data.get("name"),
            "framework": proj_data.get("framework"),
            "node_version": proj_data.get("nodeVersion"),
            "updated_at": proj_data.get("updatedAt"),
            "production_url": prod_target.get("url"),
            "aliases": prod_target.get("alias") or [],
        },
        "firewall": fw_data if fw_status == 200 else {"error": fw_data},
    }
    return _set_cached(cache_key, result)


def get_uptime_status(probe_url: str | None = None) -> dict[str, Any]:
    api_key = os.getenv("UPTIMEROBOT_API_KEY")
    ur_data: dict[str, Any] = {
        "configured": False,
        "required_env_vars": ["UPTIMEROBOT_API_KEY"],
        "monitors": [],
    }

    if api_key:
        hit, cached = _get_cached("uptimerobot:monitors")
        if hit:
            ur_data = cached
        else:
            form = urllib.parse.urlencode(
                {
                    "api_key": api_key,
                    "format": "json",
                    "logs": "1",
                    "response_times": "1",
                    "custom_uptime_ratios": "1-7-30",
                }
            ).encode("utf-8")
            status, resp = _http_json(
                "https://api.uptimerobot.com/v2/getMonitors",
                method="POST",
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                body=form,
            )
            if status == 200 and resp.get("stat") == "ok":
                monitors = [
                    {
                        "id": m.get("id"),
                        "name": m.get("friendly_name"),
                        "url": m.get("url"),
                        "status": m.get("status"),
                        "uptime_ratios": m.get("custom_uptime_ratio"),
                        "average_response_time": m.get("average_response_time"),
                        "logs": (m.get("logs") or [])[:10],
                    }
                    for m in resp.get("monitors", [])
                ]
                ur_data = _set_cached("uptimerobot:monitors", {"configured": True, "monitors": monitors})
            else:
                ur_data = {"configured": True, "error": resp, "monitors": []}

    with _telemetry_lock:
        probes = list(_uptime_probes)

    return {
        "uptimerobot": ur_data,
        "live_probes": probes[:25],
    }


def run_live_probe(target_url: str) -> dict[str, Any]:
    start = time.perf_counter()
    status_code = 0
    ok = False
    error_msg = None
    try:
        req = urllib.request.Request(target_url, method="GET")
        with urllib.request.urlopen(req, timeout=8.0) as resp:
            status_code = resp.status
            ok = 200 <= status_code < 400
    except urllib.error.HTTPError as err:
        status_code = err.code
        error_msg = str(err)
    except Exception as exc:
        error_msg = str(exc)

    latency_ms = round((time.perf_counter() - start) * 1000.0, 2)
    probe = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "url": target_url,
        "status_code": status_code,
        "ok": ok,
        "response_time_ms": latency_ms,
        "error": error_msg,
    }
    with _telemetry_lock:
        _uptime_probes.appendleft(probe)
    return probe
