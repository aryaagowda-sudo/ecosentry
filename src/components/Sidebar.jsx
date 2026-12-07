import React, { useState } from 'react'
import {
  Shield,
  Activity,
  Compass,
  ShieldAlert,
  Radio,
  FileText,
  BarChart3,
  Sliders,
  Eye,
  ChevronLeft,
  ChevronRight,
  Share2
} from 'lucide-react'

export default function Sidebar({ activeNav, setActiveNav, stats }) {
  const [collapsed, setCollapsed] = useState(false)

  const activeThreatsCount = stats?.incidents?.active || 0
  const onlineSensors = stats?.connectivity?.online || 0
  const totalSensors = stats?.connectivity?.total || 0
  const cameraOnline = stats?.camera?.online || 0
  const cameraTotal = stats?.camera?.total || 0
  const acousticOnline = stats?.acoustic?.online || 0
  const acousticTotal = stats?.acoustic?.total || 0

  return (
    <aside
      className={`sidebar ${collapsed ? 'collapsed' : ''}`}
      aria-label="Primary navigation"
    >
      {/* Top Header */}
      <div className="sidebar-header">
        <div className="brand-wrapper" title="EcoSentry Wildlife Intelligence">
          <div className="brand-icon">
            <Shield size={18} strokeWidth={2.2} />
          </div>
          <div className="brand-details" aria-hidden={collapsed}>
            <span className="brand-title">EcoSentry</span>
            <span className="brand-subtitle">WILDLIFE INTELLIGENCE</span>
          </div>
        </div>

        <button
          className="btn-sidebar-toggle es-btn-press"
          onClick={() => setCollapsed((prev) => !prev)}
          title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          aria-label={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </div>

      {/* Navigation Sections */}
      <nav className="sidebar-nav">
        {/* OPERATIONS SECTION */}
        <div className="nav-section">
          <span className="nav-section-title" aria-hidden={collapsed}>Operations</span>

          <button
            className={`nav-item ${activeNav === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveNav('overview')}
            title="Overview Dashboard"
            aria-current={activeNav === 'overview' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <Activity size={16} className="nav-item-icon" />
              <span className="nav-label">Overview</span>
            </div>
          </button>

          <button
            className={`nav-item ${activeNav === 'map' ? 'active' : ''}`}
            onClick={() => setActiveNav('map')}
            title="3D Forest Surveillance Map"
            aria-current={activeNav === 'map' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <Compass size={16} className="nav-item-icon" />
              <span className="nav-label">3D Forest Map</span>
            </div>
          </button>

          <button
            className={`nav-item ${activeNav === 'tactical' ? 'active' : ''}`}
            onClick={() => setActiveNav('tactical')}
            title="Tactical Mesh Network & Adaptive Dijkstra Routing"
            aria-current={activeNav === 'tactical' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <Share2 size={16} className="nav-item-icon" />
              <span className="nav-label">Tactical Routing</span>
            </div>
          </button>

          <button
            className={`nav-item ${activeNav === 'threats' ? 'active' : ''}`}
            onClick={() => setActiveNav('threats')}
            title="Threat & Anomaly Alerts"
            aria-current={activeNav === 'threats' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <ShieldAlert size={16} className="nav-item-icon" />
              <span className="nav-label">Threat Alerts</span>
            </div>
            {activeThreatsCount > 0 && (
              <span className="nav-counter critical" aria-label={`${activeThreatsCount} active threats`}>
                {activeThreatsCount}
              </span>
            )}
          </button>

          <button
            className={`nav-item ${activeNav === 'history' ? 'active' : ''}`}
            onClick={() => setActiveNav('history')}
            title="Incident History Log"
            aria-current={activeNav === 'history' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <FileText size={16} className="nav-item-icon" />
              <span className="nav-label">Incident History</span>
            </div>
          </button>
        </div>

        {/* MONITORING SECTION */}
        <div className="nav-section">
          <span className="nav-section-title" aria-hidden={collapsed}>Monitoring</span>

          <button
            className={`nav-item ${activeNav === 'sensors' ? 'active' : ''}`}
            onClick={() => setActiveNav('sensors')}
            title="Sensor Grid Management"
            aria-current={activeNav === 'sensors' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <Radio size={16} className="nav-item-icon" />
              <span className="nav-label">Sensor Management</span>
            </div>
            <span className="nav-counter neutral">
              {onlineSensors}/{totalSensors}
            </span>
          </button>

          <button
            className={`nav-item ${activeNav === 'wildlife' ? 'active' : ''}`}
            onClick={() => setActiveNav('wildlife')}
            title="Wildlife Detections & Sighting Logs"
            aria-current={activeNav === 'wildlife' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <Eye size={16} className="nav-item-icon" />
              <span className="nav-label">Wildlife Detections</span>
            </div>
            <span className="nav-counter neutral">
              {stats?.wildlife?.totalDetections || 0}
            </span>
          </button>

          <button
            className={`nav-item ${activeNav === 'analytics' ? 'active' : ''}`}
            onClick={() => setActiveNav('analytics')}
            title="Operations Analytics & Trends"
            aria-current={activeNav === 'analytics' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <BarChart3 size={16} className="nav-item-icon" />
              <span className="nav-label">Analytics</span>
            </div>
          </button>
        </div>

        {/* SYSTEM SECTION */}
        <div className="nav-section">
          <span className="nav-section-title" aria-hidden={collapsed}>System</span>

          <button
            className={`nav-item ${activeNav === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveNav('settings')}
            title="System Parameters & Calibration"
            aria-current={activeNav === 'settings' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <Sliders size={16} className="nav-item-icon" />
              <span className="nav-label">Settings</span>
            </div>
          </button>

          <button
            className={`nav-item ${activeNav === 'admin' ? 'active' : ''}`}
            onClick={() => setActiveNav('admin')}
            title="Platform Analytics, Security & Ops Admin"
            aria-current={activeNav === 'admin' ? 'page' : undefined}
          >
            <div className="nav-item-left">
              <Shield size={16} className="nav-item-icon" />
              <span className="nav-label">Admin &amp; Ops</span>
            </div>
          </button>
        </div>
      </nav>

      {/* System Status Panel & Officer Card */}
      <div className="sidebar-footer" aria-hidden={collapsed}>
        <div className="system-status-card">
          <div className="status-card-header">
            <span>Telemetry Status</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--accent-green)' }}>
              <span className="status-indicator-dot es-status-pulse" />
              ONLINE
            </span>
          </div>
          <div className="status-row">
            <span>Uptime:</span>
            <span className="val">{stats?.connectivity?.uptimePct || 99}%</span>
          </div>
          <div className="status-row">
            <span>Cameras:</span>
            <span className="val">{cameraOnline}/{cameraTotal} Online</span>
          </div>
          <div className="status-row">
            <span>Acoustic:</span>
            <span className="val">{acousticOnline}/{acousticTotal} Online</span>
          </div>
          <div className="status-row">
            <span>Forest Zones:</span>
            <span className="val">4 Active</span>
          </div>
        </div>

        <div className="officer-profile">
          <div className="officer-avatar">EV</div>
          <div className="officer-info">
            <span className="officer-name">Elena Vance</span>
            <span className="officer-role">Surveillance Lead • Sector 7</span>
          </div>
        </div>
      </div>
    </aside>
  )
}
