import React, { useState } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import {
  getAnalyticsConsent,
  getIntegrationConfig,
  setAnalyticsConsent,
} from '../services/telemetryService'

export default function ConsentBanner() {
  const cfg = getIntegrationConfig()
  const needsConsentPrompt = cfg.ga4Configured || cfg.clarityConfigured
  const [consent, setConsent] = useState(() => getAnalyticsConsent())

  if (!needsConsentPrompt || consent !== null) {
    return null
  }

  const handleChoice = (choice) => {
    setAnalyticsConsent(choice)
    setConsent(choice)
  }

  return (
    <div
      role="dialog"
      aria-label="Analytics privacy consent"
      style={{
        position: 'fixed',
        bottom: '16px',
        left: '16px',
        zIndex: 950,
        maxWidth: '400px',
        background: 'var(--bg-card)',
        border: '1px solid var(--border-standard)',
        borderRadius: 'var(--radius-lg)',
        boxShadow: 'var(--shadow-lg)',
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, fontSize: '13px', color: 'var(--text-primary)' }}>
          <ShieldCheck size={16} style={{ color: 'var(--accent-green)' }} />
          <span>Analytics &amp; Experience Telemetry</span>
        </div>
        <button
          onClick={() => handleChoice('denied')}
          aria-label="Dismiss and decline"
          style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
        >
          <X size={14} />
        </button>
      </div>
      <p style={{ fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
        Allow optional Google Analytics 4 and Microsoft Clarity session insights? Sensitive fields are masked and never recorded.
      </p>
      <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
        <button
          onClick={() => handleChoice('denied')}
          style={{
            padding: '6px 12px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-standard)',
            background: 'transparent',
            color: 'var(--text-secondary)',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Decline
        </button>
        <button
          onClick={() => handleChoice('granted')}
          style={{
            padding: '6px 12px',
            borderRadius: 'var(--radius-sm)',
            border: 'none',
            background: 'var(--accent-green)',
            color: '#fff',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Accept
        </button>
      </div>
    </div>
  )
}
