import { supabase, isSupabaseConfigured } from '../supabaseClient'
import { formatLocalTimestamp } from '../utils/timeUtils'
import {
  getZoneFromGridCoords,
  gridToSimulatedLatLng
} from '../components/forest3d/terrainHelper'

const ALERTS_CACHE_KEY = 'ecosentry_db_alerts_cache'
const CACHE_TTL_MS = 30_000 // 30s fast cache TTL
const AI_BACKEND_URL =
  import.meta.env.VITE_AI_BACKEND_URL ||
  (import.meta.env.DEV ? 'http://127.0.0.1:8000' : '')

let memoryAlertsCache = {
  data: null,
  fetchedAt: 0
}

function readLocalCache() {
  try {
    const raw = localStorage.getItem(ALERTS_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed?.data)) return parsed
  } catch {
    // ignore storage errors
  }
  return null
}

function writeLocalCache(data) {
  const entry = { data, fetchedAt: Date.now() }
  memoryAlertsCache = entry
  try {
    localStorage.setItem(ALERTS_CACHE_KEY, JSON.stringify(entry))
  } catch {
    // ignore storage quota errors
  }
}

export function invalidateThreatAlertsCache() {
  memoryAlertsCache = { data: null, fetchedAt: 0 }
  try {
    localStorage.removeItem(ALERTS_CACHE_KEY)
  } catch {
    // ignore
  }
  // Best-effort cache bust on AI Ranger backend so LLM sees new data immediately
  fetch(`${AI_BACKEND_URL}/api/cache/invalidate`, { method: 'POST' }).catch(() => {})
}

export function getCachedThreatAlerts() {
  if (Array.isArray(memoryAlertsCache.data)) {
    return memoryAlertsCache.data
  }
  const local = readLocalCache()
  if (local?.data) {
    memoryAlertsCache = local
    return local.data
  }
  return null
}

export async function fetchThreatAlerts({ forceRefresh = false } = {}) {
  if (!isSupabaseConfigured) return []

  const now = Date.now()
  if (!forceRefresh) {
    if (memoryAlertsCache.data && now - memoryAlertsCache.fetchedAt < CACHE_TTL_MS) {
      return memoryAlertsCache.data
    }
    const local = readLocalCache()
    if (local && now - local.fetchedAt < CACHE_TTL_MS) {
      memoryAlertsCache = local
      return local.data
    }
  }

  try {
    const { data, error } = await supabase
      .from('threat_alerts')
      .select(
        'id, node_id, sensor_id, threat_type, confidence_score, audio_clip_url, detected_at, resolved, location, status'
      )
      .order('detected_at', { ascending: false })
      .limit(100)

    if (error) {
      console.error('❌ Supabase Fetch Error:', error.message)
      return getCachedThreatAlerts() || []
    }

    const rows = data || []
    writeLocalCache(rows)
    return rows
  } catch (err) {
    console.error('❌ Unexpected exception in fetchThreatAlerts:', err)
    return getCachedThreatAlerts() || []
  }
}

export function mapDbAlertToEvent(row) {
  const rawStatus = String(row.status || 'UNRESOLVED').toUpperCase()
  const uiStatus =
    row.resolved || rawStatus === 'RESOLVED'
      ? 'resolved'
      : rawStatus === 'ACKNOWLEDGED'
      ? 'acknowledged'
      : 'active'

  const confidenceVal =
    row.confidence_score != null ? Number(row.confidence_score) : 0.9

  const locStr = String(row.location || '').trim()
  const gridMatch = locStr.match(
    /Grid\s+X:\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*Y:\s*([0-9]+(?:\.[0-9]+)?)/i
  )
  const x = gridMatch ? Math.max(0, Math.min(100, Number(gridMatch[1]))) : 50
  const y = gridMatch ? Math.max(0, Math.min(100, Number(gridMatch[2]))) : 50
  const zoneInfo = getZoneFromGridCoords(x, y)
  const latLng = gridToSimulatedLatLng(x, y)

  return {
    id: `DB-${String(row.id).slice(0, 8).toUpperCase()}`,
    supabaseId: row.id,
    type: String(row.threat_type || 'threat').toLowerCase().replace(/\s+/g, '_'),
    category: 'threat',
    title: row.threat_type || 'Recorded Threat Alert',
    description: `Persisted database alert from ${row.sensor_id || row.node_id || 'Field Sensor'} at ${locStr || zoneInfo.name}.`,
    sensorId: row.sensor_id || row.node_id || 'NODE-01',
    zoneId: zoneInfo.id,
    zoneName: locStr || zoneInfo.name,
    location: locStr || zoneInfo.name,
    coordinates: { x, y, ...latLng },
    timestamp: formatLocalTimestamp(row.detected_at),
    timeAgo: 'Synced from DB',
    confidence: confidenceVal,
    priority: confidenceVal >= 0.85 ? 'critical' : 'high',
    status: uiStatus,
    isFromDatabase: true
  }
}

export async function recordThreatAlert({ sensorId, threatType, confidence, location }) {
  if (!isSupabaseConfigured) return null
  try {
    const payload = {
      sensor_id: sensorId || 'NODE-01',
      threat_type: threatType || 'Chainsaw',
      confidence_score: Number(confidence) || 0.95,
      location: location || 'Grid Alpha',
      status: 'UNRESOLVED',
      detected_at: new Date().toISOString()
    }

    const { data, error } = await supabase
      .from('threat_alerts')
      .insert([payload])
      .select()

    if (error) {
      console.error('❌ Supabase Insertion Error Details:', error.message, error.details, error.hint)
      return null
    }

    invalidateThreatAlertsCache()
    return data
  } catch (err) {
    console.error('❌ Unexpected exception in recordThreatAlert:', err)
    return null
  }
}

export async function updateThreatAlertStatus(supabaseId, uiStatus) {
  if (!isSupabaseConfigured || !supabaseId) return null

  const normalized = String(uiStatus || '').toLowerCase()
  const dbStatus =
    normalized === 'resolved'
      ? 'RESOLVED'
      : normalized === 'acknowledged'
      ? 'ACKNOWLEDGED'
      : 'UNRESOLVED'

  try {
    const { data, error } = await supabase
      .from('threat_alerts')
      .update({
        status: dbStatus,
        resolved: dbStatus === 'RESOLVED'
      })
      .eq('id', supabaseId)
      .select()

    if (error) {
      console.error('❌ Supabase Status Update Error:', error.message)
      return null
    }

    invalidateThreatAlertsCache()
    return data
  } catch (err) {
    console.error('❌ Unexpected exception in updateThreatAlertStatus:', err)
    return null
  }
}
