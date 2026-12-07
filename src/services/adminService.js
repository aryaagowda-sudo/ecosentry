import { supabase } from '../supabaseClient'

const API_BASE_URL =
  import.meta.env.VITE_AI_BACKEND_URL ||
  (import.meta.env.DEV ? 'http://127.0.0.1:8000' : '')

async function getAuthHeaders() {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  if (!token) {
    throw new Error('Authentication required. Please sign in with a Ranger account.')
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  }
}

async function adminFetch(path, options = {}) {
  const headers = await getAuthHeaders()
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      ...headers,
      ...(options.headers || {}),
    },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(data.detail || `Request failed (${res.status})`)
  }
  return data
}

export function fetchAdminOverview(range = '7d') {
  return adminFetch(`/api/admin/overview?range=${encodeURIComponent(range)}`)
}

export function fetchAdminAnalytics(range = '7d') {
  return adminFetch(`/api/admin/analytics?range=${encodeURIComponent(range)}`)
}

export function fetchAdminVitals() {
  return adminFetch('/api/admin/vitals')
}

export function fetchAdminSecurity() {
  return adminFetch('/api/admin/security')
}

export function updateAdminSecurity(payload) {
  return adminFetch('/api/admin/security', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchAdminApiMetrics() {
  return adminFetch('/api/admin/api-metrics')
}

export function fetchVercelDeployments(limit = 15) {
  return adminFetch(`/api/admin/vercel/deployments?limit=${limit}`)
}

export function fetchVercelResources() {
  return adminFetch('/api/admin/vercel/resources')
}

export function fetchUptimeStatus() {
  return adminFetch('/api/admin/uptime')
}

export function runUptimeProbe(url) {
  return adminFetch('/api/admin/uptime/probe', {
    method: 'POST',
    body: JSON.stringify({ url }),
  })
}
