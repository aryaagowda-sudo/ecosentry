import { track } from '@vercel/analytics'

const API_BASE_URL =
  import.meta.env.VITE_AI_BACKEND_URL ||
  (import.meta.env.DEV ? 'http://127.0.0.1:8000' : '')

const GA_MEASUREMENT_ID = import.meta.env.VITE_GA_MEASUREMENT_ID || ''
const CLARITY_PROJECT_ID = import.meta.env.VITE_CLARITY_PROJECT_ID || ''
const CONSENT_KEY = 'ecosentry_analytics_consent'
const SESSION_KEY = 'ecosentry_telemetry_session_id'

let gaLoaded = false
let clarityLoaded = false
let vitalsInitialized = false

export function getIntegrationConfig() {
  return {
    vercelAnalytics: true,
    vercelSpeedInsights: true,
    ga4Configured: Boolean(GA_MEASUREMENT_ID),
    gaMeasurementId: GA_MEASUREMENT_ID || null,
    clarityConfigured: Boolean(CLARITY_PROJECT_ID),
    clarityProjectId: CLARITY_PROJECT_ID || null,
  }
}

export function getAnalyticsConsent() {
  try {
    return localStorage.getItem(CONSENT_KEY)
  } catch {
    return null
  }
}

export function setAnalyticsConsent(value) {
  try {
    localStorage.setItem(CONSENT_KEY, value)
  } catch {
    // ignore storage errors
  }
  if (value === 'granted') {
    loadThirdPartyAnalytics()
  }
}

function getSessionId() {
  try {
    let sid = sessionStorage.getItem(SESSION_KEY)
    if (!sid) {
      sid = `es_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`
      sessionStorage.setItem(SESSION_KEY, sid)
    }
    return sid
  } catch {
    return 'es_anon'
  }
}

function detectDeviceAndBrowser() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  let device = 'Desktop'
  if (/Mobi|Android|iPhone/i.test(ua)) device = 'Mobile'
  else if (/iPad|Tablet/i.test(ua)) device = 'Tablet'

  let browser = 'Other'
  if (/Edg\//i.test(ua)) browser = 'Edge'
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome'
  else if (/Firefox\//i.test(ua)) browser = 'Firefox'
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari'

  return { device, browser }
}

function postTelemetry(payload) {
  try {
    const url = `${API_BASE_URL}/api/telemetry/collect`
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {})
  } catch {
    // non-blocking telemetry
  }
}

export function loadThirdPartyAnalytics() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (getAnalyticsConsent() !== 'granted') return

  if (GA_MEASUREMENT_ID && !gaLoaded) {
    gaLoaded = true
    window.dataLayer = window.dataLayer || []
    window.gtag = function gtag() {
      window.dataLayer.push(arguments)
    }
    window.gtag('js', new Date())
    window.gtag('config', GA_MEASUREMENT_ID, {
      anonymize_ip: true,
      send_page_view: false,
    })

    const script = document.createElement('script')
    script.async = true
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`
    document.head.appendChild(script)
  }

  if (CLARITY_PROJECT_ID && !clarityLoaded) {
    clarityLoaded = true
    ;(function (c, l, a, r, i, t, y) {
      c[a] =
        c[a] ||
        function () {
          ;(c[a].q = c[a].q || []).push(arguments)
        }
      t = l.createElement(r)
      t.async = 1
      t.src = 'https://www.clarity.ms/tag/' + i
      y = l.getElementsByTagName(r)[0]
      y.parentNode.insertBefore(t, y)
    })(window, document, 'clarity', 'script', CLARITY_PROJECT_ID)
  }
}

export function trackPageView(section) {
  const page = section ? `/${section}` : '/'
  const { device, browser } = detectDeviceAndBrowser()
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
  const utmSource = params?.get('utm_source') || null
  const referrer =
    typeof document !== 'undefined' && document.referrer
      ? (() => {
          try {
            return new URL(document.referrer).hostname || 'Direct'
          } catch {
            return document.referrer
          }
        })()
      : 'Direct'

  postTelemetry({
    kind: 'pageview',
    session_id: getSessionId(),
    page,
    referrer,
    utm_source: utmSource,
    device,
    browser,
  })

  try {
    track('section_view', { section: section || 'overview' })
  } catch {
    // ignore
  }

  if (typeof window !== 'undefined' && typeof window.gtag === 'function' && getAnalyticsConsent() === 'granted') {
    window.gtag('event', 'page_view', {
      page_path: page,
      page_title: `EcoSentry — ${section || 'overview'}`,
    })
  }
}

export function trackConversionEvent(name, params = {}) {
  try {
    track(name, params)
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined' && typeof window.gtag === 'function' && getAnalyticsConsent() === 'granted') {
    window.gtag('event', name, params)
  }
}

export function initWebVitalsCollection() {
  if (vitalsInitialized || typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') {
    return
  }
  vitalsInitialized = true
  const { device } = detectDeviceAndBrowser()
  const sendVital = (name, value) => {
    if (typeof value !== 'number' || Number.isNaN(value)) return
    postTelemetry({
      kind: 'vital',
      name,
      value,
      page: window.location.pathname || '/',
      device,
    })
  }

  // TTFB from Navigation Timing
  try {
    const nav = performance.getEntriesByType('navigation')?.[0]
    if (nav && nav.responseStart > 0) {
      sendVital('TTFB', Math.round(nav.responseStart - nav.requestStart))
    }
  } catch {}

  // FCP
  try {
    const fcpObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === 'first-contentful-paint') {
          sendVital('FCP', Math.round(entry.startTime))
          fcpObserver.disconnect()
        }
      }
    })
    fcpObserver.observe({ type: 'paint', buffered: true })
  } catch {}

  // LCP
  try {
    let lastLcp = 0
    const lcpObserver = new PerformanceObserver((list) => {
      const entries = list.getEntries()
      const last = entries[entries.length - 1]
      if (last) lastLcp = Math.round(last.startTime)
    })
    lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true })
    window.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden' && lastLcp > 0) {
          sendVital('LCP', lastLcp)
          lcpObserver.disconnect()
        }
      },
      { once: true }
    )
    setTimeout(() => {
      if (lastLcp > 0) sendVital('LCP', lastLcp)
    }, 5000)
  } catch {}

  // CLS
  try {
    let clsValue = 0
    const clsObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) {
          clsValue += entry.value
        }
      }
    })
    clsObserver.observe({ type: 'layout-shift', buffered: true })
    window.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') {
          sendVital('CLS', Number(clsValue.toFixed(4)))
        }
      },
      { once: true }
    )
  } catch {}

  // INP (via event timing)
  try {
    let maxInteraction = 0
    const inpObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration > maxInteraction) {
          maxInteraction = Math.round(entry.duration)
        }
      }
    })
    inpObserver.observe({ type: 'event', buffered: true, durationThreshold: 16 })
    window.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden' && maxInteraction > 0) {
          sendVital('INP', maxInteraction)
        }
      },
      { once: true }
    )
  } catch {}
}
