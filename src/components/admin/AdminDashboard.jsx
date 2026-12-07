import React, { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  BarChart3,
  Cpu,
  ExternalLink,
  Gauge,
  Globe,
  Lock,
  Moon,
  RefreshCw,
  Rocket,
  Server,
  Settings as SettingsIcon,
  Shield,
  Sun,
  Users,
} from 'lucide-react'
import {
  fetchAdminOverview,
  fetchVercelDeployments,
  fetchVercelResources,
  runUptimeProbe,
  updateAdminSecurity,
} from '../../services/adminService'
import {
  getAnalyticsConsent,
  getIntegrationConfig,
  setAnalyticsConsent,
} from '../../services/telemetryService'
import { HorizontalBarList, TrafficTimelineChart } from './AdminCharts'
import './admin.css'

const ADMIN_SECTIONS = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'analytics', label: 'Website Analytics', icon: BarChart3 },
  { id: 'sources', label: 'Traffic Sources', icon: Globe },
  { id: 'visitors', label: 'Visitor Insights', icon: Users },
  { id: 'performance', label: 'Performance Monitoring', icon: Gauge },
  { id: 'security', label: 'Security & Firewall', icon: Shield },
  { id: 'api', label: 'API Monitoring', icon: Server },
  { id: 'resources', label: 'Resource Usage', icon: Cpu },
  { id: 'uptime', label: 'Uptime Monitoring', icon: Activity },
  { id: 'deployments', label: 'Deployment History', icon: Rocket },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
]

function ratingBadge(rating) {
  if (rating === 'good') return 'ok'
  if (rating === 'needs-improvement') return 'warn'
  if (rating === 'poor') return 'bad'
  return 'neutral'
}

export default function AdminDashboard({ currentRole }) {
  const [section, setSection] = useState('overview')
  const [range, setRange] = useState('7d')
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('ecosentry_admin_theme') || 'dark'
    } catch {
      return 'dark'
    }
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [overview, setOverview] = useState(null)
  const [deploymentsData, setDeploymentsData] = useState(null)
  const [resourcesData, setResourcesData] = useState(null)
  const [probeUrl, setProbeUrl] = useState('https://ecosentry-topaz.vercel.app/api/health')
  const [probing, setProbing] = useState(false)
  const [ipToBlock, setIpToBlock] = useState('')
  const [blockReason, setBlockReason] = useState('Suspicious traffic')
  const [consentState, setConsentState] = useState(() => getAnalyticsConsent() || 'unset')

  const integrationCfg = getIntegrationConfig()

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    try {
      localStorage.setItem('ecosentry_admin_theme', next)
    } catch {}
  }

  const loadData = useCallback(async () => {
    if (currentRole !== 'RANGER') return
    setLoading(true)
    setError(null)
    try {
      const ov = await fetchAdminOverview(range)
      setOverview(ov)
      if (section === 'deployments' || section === 'overview') {
        const deps = await fetchVercelDeployments(15).catch((e) => ({ configured: false, error: e.message, deployments: [] }))
        setDeploymentsData(deps)
      }
      if (section === 'resources' || section === 'security' || section === 'overview') {
        const res = await fetchVercelResources().catch((e) => ({ configured: false, error: e.message }))
        setResourcesData(res)
      }
    } catch (err) {
      setError(err.message || 'Failed to load admin telemetry')
    } finally {
      setLoading(false)
    }
  }, [currentRole, range, section])

  useEffect(() => {
    loadData()
  }, [loadData])

  if (currentRole !== 'RANGER') {
    return (
      <div className="adm-card" style={{ maxWidth: '560px', margin: '32px auto', textAlign: 'center', padding: '28px' }}>
        <div style={{ display: 'flex', justifyContent: 'center', color: 'var(--accent-amber)' }}>
          <Lock size={32} />
        </div>
        <h3 style={{ margin: 0 }}>Ranger Admin Authentication Required</h3>
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
          The Platform Analytics, Security &amp; Ops Admin Dashboard is restricted to authenticated Ranger accounts. Sign out of Guest mode and log in with a Ranger account to access live monitoring and security controls.
        </p>
      </div>
    )
  }

  const analytics = overview?.analytics
  const vitals = overview?.vitals
  const apiMetrics = overview?.api_metrics
  const security = overview?.security
  const uptime = overview?.uptime

  const handleToggleEnforce = async () => {
    try {
      const updated = await updateAdminSecurity({ enforce_mode: !security?.enforce_mode })
      setOverview((prev) => (prev ? { ...prev, security: updated } : prev))
    } catch (err) {
      setError(err.message)
    }
  }

  const handleToggleBots = async () => {
    try {
      const updated = await updateAdminSecurity({ block_bots: !security?.block_bots })
      setOverview((prev) => (prev ? { ...prev, security: updated } : prev))
    } catch (err) {
      setError(err.message)
    }
  }

  const handleBlockIp = async (e) => {
    e.preventDefault()
    if (!ipToBlock.trim()) return
    try {
      const updated = await updateAdminSecurity({ block_ip: ipToBlock.trim(), block_reason: blockReason.trim() || 'Manual block' })
      setOverview((prev) => (prev ? { ...prev, security: updated } : prev))
      setIpToBlock('')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleUnblockIp = async (ip) => {
    try {
      const updated = await updateAdminSecurity({ unblock_ip: ip })
      setOverview((prev) => (prev ? { ...prev, security: updated } : prev))
    } catch (err) {
      setError(err.message)
    }
  }

  const handleRunProbe = async () => {
    setProbing(true)
    try {
      const probe = await runUptimeProbe(probeUrl)
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              uptime: {
                ...prev.uptime,
                live_probes: [probe, ...(prev.uptime?.live_probes || [])].slice(0, 25),
              },
            }
          : prev
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setProbing(false)
    }
  }

  const handleConsentChange = (val) => {
    setAnalyticsConsent(val)
    setConsentState(val)
  }

  return (
    <div className="adm-shell" data-admin-theme={theme}>
      <aside className="adm-nav" aria-label="Admin Dashboard Sections">
        <div className="adm-nav-heading">Platform &amp; Ops Admin</div>
        {ADMIN_SECTIONS.map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              className={`adm-nav-btn ${section === item.id ? 'active' : ''}`}
              onClick={() => setSection(item.id)}
            >
              <Icon size={15} />
              <span>{item.label}</span>
            </button>
          )
        })}
      </aside>

      <div className="adm-main">
        <div className="adm-topbar">
          <div className="adm-title-group">
            <h2>{ADMIN_SECTIONS.find((s) => s.id === section)?.label}</h2>
            <p>Real-time telemetry, security, performance, and Vercel platform operations</p>
          </div>
          <div className="adm-controls">
            <select
              className="adm-select"
              value={range}
              onChange={(e) => setRange(e.target.value)}
              aria-label="Date range filter"
            >
              <option value="24h">Last 24 Hours</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
            </select>
            <button className="adm-btn" onClick={toggleTheme} title="Toggle Dark/Light mode">
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <button className="adm-btn primary" onClick={loadData} disabled={loading}>
              <RefreshCw size={14} />
              <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        <div className="adm-content">
          {error && (
            <div className="adm-setup-box" style={{ borderColor: 'var(--adm-danger)', color: 'var(--adm-danger)' }}>
              <strong>Error:</strong> {error}
            </div>
          )}

          {section === 'overview' && (
            <>
              <div className="adm-grid-4">
                <div className="adm-card">
                  <span className="adm-kpi-label">Observed Page Views</span>
                  <span className="adm-kpi-value">{analytics?.total_page_views ?? 0}</span>
                  <span className="adm-kpi-sub">Range: {range} (runtime telemetry)</span>
                </div>
                <div className="adm-card">
                  <span className="adm-kpi-label">Unique Sessions</span>
                  <span className="adm-kpi-value">{analytics?.unique_visitors ?? 0}</span>
                  <span className="adm-kpi-sub">Distinct browser sessions</span>
                </div>
                <div className="adm-card">
                  <span className="adm-kpi-label">API Avg / P95 Latency</span>
                  <span className="adm-kpi-value">{apiMetrics?.avg_latency_ms ?? 0}ms</span>
                  <span className="adm-kpi-sub">P95: {apiMetrics?.p95_latency_ms ?? 0}ms • {apiMetrics?.total_requests ?? 0} reqs</span>
                </div>
                <div className="adm-card">
                  <span className="adm-kpi-label">Security Mode</span>
                  <span className="adm-kpi-value" style={{ fontSize: '18px' }}>
                    {security?.enforce_mode ? 'ENFORCING' : 'MONITORING'}
                  </span>
                  <span className="adm-kpi-sub">{security?.recent_events?.length ?? 0} logged security events</span>
                </div>
              </div>

              <div className="adm-card">
                <div className="adm-card-title">
                  <span>Traffic Trend ({range})</span>
                  <span className="adm-badge ok">Live Runtime Telemetry</span>
                </div>
                <TrafficTimelineChart data={analytics?.timeline || []} />
              </div>

              <div className="adm-grid-2">
                <div className="adm-card">
                  <div className="adm-card-title">Integration Readiness</div>
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <tbody>
                        <tr>
                          <td>Vercel Web Analytics</td>
                          <td><span className="adm-badge ok">Active</span></td>
                        </tr>
                        <tr>
                          <td>Vercel Speed Insights</td>
                          <td><span className="adm-badge ok">Active</span></td>
                        </tr>
                        <tr>
                          <td>Google Analytics 4</td>
                          <td>
                            <span className={`adm-badge ${integrationCfg.ga4Configured ? 'ok' : 'warn'}`}>
                              {integrationCfg.ga4Configured ? integrationCfg.gaMeasurementId : 'Needs VITE_GA_MEASUREMENT_ID'}
                            </span>
                          </td>
                        </tr>
                        <tr>
                          <td>Microsoft Clarity</td>
                          <td>
                            <span className={`adm-badge ${integrationCfg.clarityConfigured ? 'ok' : 'warn'}`}>
                              {integrationCfg.clarityConfigured ? integrationCfg.clarityProjectId : 'Needs VITE_CLARITY_PROJECT_ID'}
                            </span>
                          </td>
                        </tr>
                        <tr>
                          <td>Vercel Platform API</td>
                          <td>
                            <span className={`adm-badge ${deploymentsData?.configured ? 'ok' : 'warn'}`}>
                              {deploymentsData?.configured ? 'Connected' : 'Needs VERCEL_API_TOKEN'}
                            </span>
                          </td>
                        </tr>
                        <tr>
                          <td>UptimeRobot API</td>
                          <td>
                            <span className={`adm-badge ${uptime?.uptimerobot?.configured ? 'ok' : 'warn'}`}>
                              {uptime?.uptimerobot?.configured ? 'Connected' : 'Needs UPTIMEROBOT_API_KEY'}
                            </span>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="adm-card">
                  <div className="adm-card-title">Top Visited Sections</div>
                  <HorizontalBarList items={analytics?.top_pages || []} labelKey="page" valueKey="views" />
                </div>
              </div>
            </>
          )}

          {section === 'analytics' && (
            <>
              <div className="adm-grid-4">
                <div className="adm-card">
                  <span className="adm-kpi-label">Total Page Views</span>
                  <span className="adm-kpi-value">{analytics?.total_page_views ?? 0}</span>
                </div>
                <div className="adm-card">
                  <span className="adm-kpi-label">Unique Visitors</span>
                  <span className="adm-kpi-value">{analytics?.unique_visitors ?? 0}</span>
                </div>
                <div className="adm-card">
                  <span className="adm-kpi-label">Vercel Web Analytics</span>
                  <span className="adm-badge ok">SDK Mounted</span>
                  <a href="https://vercel.com/arya-3d89/ecosentry/analytics" target="_blank" rel="noreferrer" className="adm-kpi-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    Open Vercel Analytics <ExternalLink size={11} />
                  </a>
                </div>
                <div className="adm-card">
                  <span className="adm-kpi-label">Google Analytics 4</span>
                  <span className={`adm-badge ${integrationCfg.ga4Configured ? 'ok' : 'warn'}`}>
                    {integrationCfg.ga4Configured ? 'Configured' : 'Not Configured'}
                  </span>
                </div>
              </div>
              <div className="adm-card">
                <div className="adm-card-title">Daily Traffic Trend</div>
                <TrafficTimelineChart data={analytics?.timeline || []} />
              </div>
              <div className="adm-card">
                <div className="adm-card-title">Most Visited Pages / Sections</div>
                <HorizontalBarList items={analytics?.top_pages || []} labelKey="page" valueKey="views" />
              </div>
            </>
          )}

          {section === 'sources' && (
            <div className="adm-grid-2">
              <div className="adm-card">
                <div className="adm-card-title">Referrers &amp; UTM Sources</div>
                <HorizontalBarList
                  items={analytics?.traffic_sources || []}
                  labelKey="source"
                  valueKey="visits"
                  emptyText="No traffic sources recorded yet."
                />
              </div>
              <div className="adm-card">
                <div className="adm-card-title">GA4 Acquisition Integration</div>
                <div className="adm-setup-box">
                  {integrationCfg.ga4Configured ? (
                    <>
                      Google Analytics 4 (<strong>{integrationCfg.gaMeasurementId}</strong>) is active when user consent is granted. Page views and conversion events are forwarded automatically.
                    </>
                  ) : (
                    <>
                      Set <code>VITE_GA_MEASUREMENT_ID</code> (e.g. <code>G-XXXXXXXXXX</code>) in Vercel Environment Variables and redeploy to enable GA4 acquisition and conversion tracking.
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'visitors' && (
            <div className="adm-grid-2">
              <div className="adm-card">
                <div className="adm-card-title">Device Breakdown</div>
                <HorizontalBarList items={analytics?.devices || []} labelKey="name" valueKey="count" />
              </div>
              <div className="adm-card">
                <div className="adm-card-title">Browser Breakdown</div>
                <HorizontalBarList items={analytics?.browsers || []} labelKey="name" valueKey="count" />
              </div>
              <div className="adm-card">
                <div className="adm-card-title">Geographical Distribution (Vercel Edge Headers)</div>
                <HorizontalBarList
                  items={analytics?.countries || []}
                  labelKey="country"
                  valueKey="count"
                  emptyText="Geo headers appear on live Vercel Edge deployments (unavailable on localhost)."
                />
              </div>
              <div className="adm-card">
                <div className="adm-card-title">Microsoft Clarity Session &amp; Heatmaps</div>
                <div className="adm-setup-box">
                  {integrationCfg.clarityConfigured ? (
                    <>
                      Microsoft Clarity (<strong>{integrationCfg.clarityProjectId}</strong>) is enabled with PII masking (<code>data-clarity-mask=&quot;true&quot;</code>) when consent is granted.
                    </>
                  ) : (
                    <>
                      Set <code>VITE_CLARITY_PROJECT_ID</code> in Vercel Environment Variables to enable click heatmaps, scroll heatmaps, and masked session recordings.
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'performance' && (
            <>
              <div className="adm-grid-4">
                {['LCP', 'INP', 'CLS', 'FCP', 'TTFB'].map((metric) => {
                  const m = vitals?.metrics?.[metric]
                  return (
                    <div key={metric} className="adm-card">
                      <span className="adm-kpi-label">{metric} (P75)</span>
                      <span className="adm-kpi-value">
                        {m ? (metric === 'CLS' ? m.p75 : `${m.p75}ms`) : '—'}
                      </span>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className={`adm-badge ${ratingBadge(m?.rating)}`}>
                          {m ? m.rating : 'No samples yet'}
                        </span>
                        {m && <span className="adm-kpi-sub">{m.samples} samples</span>}
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="adm-card">
                <div className="adm-card-title">
                  <span>Optimization Diagnostics</span>
                  <span className="adm-badge ok">Vercel Speed Insights Mounted</span>
                </div>
                {vitals?.recommendations?.length > 0 ? (
                  <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: 'var(--adm-secondary)' }}>
                    {vitals.recommendations.map((rec, i) => (
                      <li key={i} style={{ marginBottom: '6px' }}>{rec}</li>
                    ))}
                  </ul>
                ) : (
                  <div className="adm-empty-inline">
                    {vitals?.samples_total
                      ? 'All observed Core Web Vitals are within Good thresholds.'
                      : 'No Web Vitals samples collected yet. Browse the app to record real LCP, INP, CLS, FCP, and TTFB measurements.'}
                  </div>
                )}
              </div>
            </>
          )}

          {section === 'security' && (
            <>
              <div className="adm-grid-2">
                <div className="adm-card">
                  <div className="adm-card-title">API Security &amp; Rate Limiting Policy</div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      className={`adm-btn ${security?.enforce_mode ? 'danger' : 'primary'}`}
                      onClick={handleToggleEnforce}
                    >
                      Mode: {security?.enforce_mode ? 'Enforcing (Block Abusive Traffic)' : 'Monitoring (Log Only)'}
                    </button>
                    <button className="adm-btn" onClick={handleToggleBots}>
                      Bot Blocking: {security?.block_bots ? 'ON' : 'OFF (Log Only)'}
                    </button>
                  </div>
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Endpoint</th>
                          <th>Limit</th>
                          <th>Window</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(security?.rate_limits || {}).map(([ep, cfg]) => (
                          <tr key={ep}>
                            <td className="adm-mono">{ep}</td>
                            <td>{cfg.limit} req</td>
                            <td>{cfg.window_sec}s</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="adm-card">
                  <div className="adm-card-title">IP Blocklist Management</div>
                  <form onSubmit={handleBlockIp} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                      className="adm-input"
                      placeholder="IP address to block"
                      value={ipToBlock}
                      onChange={(e) => setIpToBlock(e.target.value)}
                      data-clarity-mask="true"
                    />
                    <input
                      className="adm-input"
                      placeholder="Reason"
                      value={blockReason}
                      onChange={(e) => setBlockReason(e.target.value)}
                    />
                    <button type="submit" className="adm-btn danger">Block IP</button>
                  </form>
                  {security?.blocked_ips?.length > 0 ? (
                    <div className="adm-table-wrap">
                      <table className="adm-table">
                        <tbody>
                          {security.blocked_ips.map((b) => (
                            <tr key={b.ip}>
                              <td className="adm-mono">{b.ip}</td>
                              <td>{b.reason}</td>
                              <td>
                                <button className="adm-btn" onClick={() => handleUnblockIp(b.ip)}>Unblock</button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="adm-empty-inline">No manually blocked IPs.</div>
                  )}
                </div>
              </div>

              <div className="adm-card">
                <div className="adm-card-title">Recent Security &amp; Suspicious Request Events</div>
                {security?.recent_events?.length > 0 ? (
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Type</th>
                          <th>IP</th>
                          <th>Path</th>
                          <th>Action</th>
                          <th>Detail</th>
                        </tr>
                      </thead>
                      <tbody>
                        {security.recent_events.map((ev, idx) => (
                          <tr key={idx}>
                            <td className="adm-mono">{ev.timestamp.slice(0, 19)}Z</td>
                            <td>{ev.type}</td>
                            <td className="adm-mono">{ev.ip_masked}</td>
                            <td className="adm-mono">{ev.path}</td>
                            <td>
                              <span className={`adm-badge ${ev.action === 'blocked' ? 'bad' : 'warn'}`}>
                                {ev.action}
                              </span>
                            </td>
                            <td>{ev.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="adm-empty-inline">No suspicious requests or rate-limit triggers recorded.</div>
                )}
              </div>
            </>
          )}

          {section === 'api' && (
            <>
              <div className="adm-grid-4">
                <div className="adm-card">
                  <span className="adm-kpi-label">Observed Requests</span>
                  <span className="adm-kpi-value">{apiMetrics?.total_requests ?? 0}</span>
                </div>
                <div className="adm-card">
                  <span className="adm-kpi-label">Error Rate</span>
                  <span className="adm-kpi-value">{apiMetrics?.error_rate_pct ?? 0}%</span>
                  <span className="adm-kpi-sub">4xx: {apiMetrics?.errors_4xx ?? 0} • 5xx: {apiMetrics?.errors_5xx ?? 0}</span>
                </div>
                <div className="adm-card">
                  <span className="adm-kpi-label">Avg Latency</span>
                  <span className="adm-kpi-value">{apiMetrics?.avg_latency_ms ?? 0}ms</span>
                </div>
                <div className="adm-card">
                  <span className="adm-kpi-label">P95 Latency</span>
                  <span className="adm-kpi-value">{apiMetrics?.p95_latency_ms ?? 0}ms</span>
                </div>
              </div>

              <div className="adm-card">
                <div className="adm-card-title">Endpoint Performance Breakdown</div>
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>Endpoint</th>
                        <th>Requests</th>
                        <th>Errors</th>
                        <th>Avg Latency</th>
                        <th>P95 Latency</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(apiMetrics?.endpoints || []).map((ep) => (
                        <tr key={ep.path}>
                          <td className="adm-mono">{ep.path}</td>
                          <td>{ep.requests}</td>
                          <td>{ep.errors}</td>
                          <td>{ep.avg_latency_ms}ms</td>
                          <td>{ep.p95_latency_ms}ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {section === 'resources' && (
            <div className="adm-card">
              <div className="adm-card-title">Vercel Project &amp; Resource Configuration</div>
              {resourcesData?.configured && resourcesData?.project ? (
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <tbody>
                      <tr><td>Project Name</td><td className="adm-mono">{resourcesData.project.name}</td></tr>
                      <tr><td>Project ID</td><td className="adm-mono">{resourcesData.project.id}</td></tr>
                      <tr><td>Framework</td><td>{resourcesData.project.framework}</td></tr>
                      <tr><td>Node Version</td><td>{resourcesData.project.node_version}</td></tr>
                      <tr><td>Production Aliases</td><td className="adm-mono">{(resourcesData.project.aliases || []).join(', ')}</td></tr>
                      <tr>
                        <td>Vercel Dashboard Usage</td>
                        <td>
                          <a href="https://vercel.com/arya-3d89/ecosentry/observability" target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            View Bandwidth, Function Invocations &amp; Edge Metrics on Vercel <ExternalLink size={12} />
                          </a>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="adm-setup-box">
                  <strong>Vercel API Token Not Configured</strong>
                  <p style={{ margin: '6px 0 0' }}>
                    Add <code>VERCEL_API_TOKEN</code> (plus optional <code>VERCEL_PROJECT_ID</code> and <code>VERCEL_TEAM_ID</code>) to your Vercel Project Environment Variables to load live project, firewall, and deployment data securely on the server.
                  </p>
                </div>
              )}
            </div>
          )}

          {section === 'uptime' && (
            <>
              <div className="adm-card">
                <div className="adm-card-title">Live HTTP Availability Probe</div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    className="adm-input"
                    style={{ flex: 1, minWidth: '240px' }}
                    value={probeUrl}
                    onChange={(e) => setProbeUrl(e.target.value)}
                  />
                  <button className="adm-btn primary" onClick={handleRunProbe} disabled={probing}>
                    {probing ? 'Probing...' : 'Run Live Probe'}
                  </button>
                </div>
                {uptime?.live_probes?.length > 0 ? (
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Timestamp</th>
                          <th>Target URL</th>
                          <th>Status</th>
                          <th>Response Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {uptime.live_probes.map((p, i) => (
                          <tr key={i}>
                            <td className="adm-mono">{p.timestamp.slice(0, 19)}Z</td>
                            <td className="adm-mono">{p.url}</td>
                            <td>
                              <span className={`adm-badge ${p.ok ? 'ok' : 'bad'}`}>
                                {p.status_code || 'ERR'}
                              </span>
                            </td>
                            <td className="adm-mono">{p.response_time_ms}ms</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="adm-empty-inline">Click &quot;Run Live Probe&quot; to test HTTP status and response time.</div>
                )}
              </div>

              <div className="adm-card">
                <div className="adm-card-title">UptimeRobot Monitors</div>
                {uptime?.uptimerobot?.configured ? (
                  uptime.uptimerobot.monitors?.length > 0 ? (
                    <div className="adm-table-wrap">
                      <table className="adm-table">
                        <thead>
                          <tr>
                            <th>Monitor</th>
                            <th>URL</th>
                            <th>Status</th>
                            <th>Uptime (1d/7d/30d)</th>
                            <th>Avg Response</th>
                          </tr>
                        </thead>
                        <tbody>
                          {uptime.uptimerobot.monitors.map((m) => (
                            <tr key={m.id}>
                              <td>{m.name}</td>
                              <td className="adm-mono">{m.url}</td>
                              <td>
                                <span className={`adm-badge ${m.status === 2 ? 'ok' : 'bad'}`}>
                                  {m.status === 2 ? 'UP' : `CODE ${m.status}`}
                                </span>
                              </td>
                              <td className="adm-mono">{m.uptime_ratios}%</td>
                              <td className="adm-mono">{m.average_response_time}ms</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="adm-empty-inline">No UptimeRobot monitors found for this API key.</div>
                  )
                ) : (
                  <div className="adm-setup-box">
                    Add <code>UPTIMEROBOT_API_KEY</code> to Vercel Environment Variables to display external UptimeRobot monitors, outage logs, and 1d/7d/30d uptime ratios.
                  </div>
                )}
              </div>
            </>
          )}

          {section === 'deployments' && (
            <div className="adm-card">
              <div className="adm-card-title">Vercel Deployment History</div>
              {deploymentsData?.configured ? (
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>Commit</th>
                        <th>Message</th>
                        <th>Branch</th>
                        <th>Target</th>
                        <th>State</th>
                        <th>Duration</th>
                        <th>Inspector</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(deploymentsData.deployments || []).map((d) => (
                        <tr key={d.id}>
                          <td className="adm-mono">{d.commit_sha || '—'}</td>
                          <td>{d.commit_message || d.url}</td>
                          <td className="adm-mono">{d.branch || '—'}</td>
                          <td>{d.target}</td>
                          <td>
                            <span className={`adm-badge ${d.state === 'READY' ? 'ok' : d.state === 'ERROR' ? 'bad' : 'warn'}`}>
                              {d.state}
                            </span>
                          </td>
                          <td className="adm-mono">{d.duration_sec != null ? `${d.duration_sec}s` : '—'}</td>
                          <td>
                            {d.inspector_url ? (
                              <a href={d.inspector_url} target="_blank" rel="noreferrer">Open</a>
                            ) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="adm-setup-box">
                  Add <code>VERCEL_API_TOKEN</code> to Vercel Environment Variables to fetch live deployment history from the Vercel REST API.
                </div>
              )}
            </div>
          )}

          {section === 'settings' && (
            <div className="adm-grid-2">
              <div className="adm-card">
                <div className="adm-card-title">Privacy &amp; Consent Controls</div>
                <p style={{ fontSize: '12.5px', color: 'var(--adm-secondary)', margin: 0 }}>
                  Current third-party analytics consent: <strong>{consentState}</strong>
                </p>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button className="adm-btn primary" onClick={() => handleConsentChange('granted')}>
                    Grant Consent (GA4 &amp; Clarity)
                  </button>
                  <button className="adm-btn" onClick={() => handleConsentChange('denied')}>
                    Revoke / Decline
                  </button>
                </div>
              </div>

              <div className="adm-card">
                <div className="adm-card-title">Required Environment Variables</div>
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <tbody>
                      <tr><td className="adm-mono">VERCEL_API_TOKEN</td><td>Server-only • Resource Usage, Firewall &amp; Deployments</td></tr>
                      <tr><td className="adm-mono">UPTIMEROBOT_API_KEY</td><td>Server-only • External UptimeRobot Monitors</td></tr>
                      <tr><td className="adm-mono">VITE_GA_MEASUREMENT_ID</td><td>Client • Google Analytics 4 (G-XXXXXXXXXX)</td></tr>
                      <tr><td className="adm-mono">VITE_CLARITY_PROJECT_ID</td><td>Client • Microsoft Clarity Heatmaps &amp; Recordings</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
