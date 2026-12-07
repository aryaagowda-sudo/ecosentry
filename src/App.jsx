import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { Download, AlertTriangle, Shield } from 'lucide-react'
import Sidebar from './components/Sidebar'
import { supabase, isSupabaseConfigured } from './supabaseClient'
import Login from "./Login"

import TopNav from './components/TopNav'
import OverviewCards from './components/OverviewCards'
import ForestMapContainer from './components/forest3d/ForestMapContainer'
import ThreatAlertsPanel from './components/ThreatAlertsPanel'
import SensorHealthPanel from './components/SensorHealthPanel'
import WildlifeSummaryTable from './components/WildlifeSummaryTable'
import IncidentHistoryTable from './components/IncidentHistoryTable'
import SensorManagementView from './components/SensorManagementView'
import WildlifeDetectionsView from './components/WildlifeDetectionsView'
import AnalyticsView from './components/AnalyticsView'
import SettingsView from './components/SettingsView'
import AdminDashboard from './components/admin/AdminDashboard'
import ConsentBanner from './components/ConsentBanner'
import {
  initWebVitalsCollection,
  loadThirdPartyAnalytics,
  trackPageView
} from './services/telemetryService'
import MarkerDetailModal from './components/MarkerDetailModal'
import TacticalRoutingView from './components/tactical/TacticalRoutingView'
import {
  fetchThreatAlerts,
  mapDbAlertToEvent,
  recordThreatAlert,
  updateThreatAlertStatus
} from './services/dbService'
import { formatLocalTimestamp, formatLocalDate } from './utils/timeUtils'
import RangerAssistant from './components/RangerAssistant'

import {
  DEFAULT_COMMUNICATION_RANGE,
  DEFAULT_ACOUSTIC_RANGE,
  generateSensorTopology,
  getBaseStation
} from './services/meshNetwork/sensorTopology.js'
import { detectAcousticEvent, selectPacketOriginator } from './services/meshNetwork/acousticDetection.js'
import { estimateSourceLocation } from './services/meshNetwork/incidentFusion.js'
import { buildMeshGraph } from './services/meshNetwork/graphBuilder.js'
import { findShortestPath } from './services/meshNetwork/dijkstra.js'
import { createMeshPacket, stepMeshPacket } from './services/meshNetwork/packetSimulator.js'
import { enqueueMessageAtSensor } from './services/meshNetwork/storeAndForward.js'

import {
  INITIAL_SENSORS,
  INITIAL_EVENTS,
  SIMULATED_ZONES,
  ANIMAL_TRAILS
} from './data/mockData'
import {
  calculateDashboardStats,
  generateRandomDemoIncident
} from './services/dataService'
import {
  sendIncidentEmailNotification,
  EMAIL_NOTIFICATION_MODES,
  DEFAULT_EMAIL_NOTIFICATION_MODE
} from './services/emailService'

import {
  ROLES,
  getRoleFromSession,
  createGuestSession,
  canConfigureEmailNotifications
} from './services/authService'

import './App.css'
import './styles/upgrades.css'

export default function App() {
  const [session, setSession] = useState(() => {
    try {
      if (localStorage.getItem('ecosentry_guest_session') === 'true') {
        return createGuestSession()
      }
    } catch {}
    return null
  })
  const [loading, setLoading] = useState(true)
  const [isEnteringDashboard, setIsEnteringDashboard] = useState(false)

  useEffect(() => {
    // 1. Check if Guest session was active
    try {
      if (localStorage.getItem('ecosentry_guest_session') === 'true') {
        setSession(createGuestSession())
        setLoading(false)
        return
      }
    } catch {}

    // 2. Check for active Supabase session to preserve session on page reload
    supabase.auth.getSession().catch(() => ({ data: { session: null } })).then(async ({ data: { session: fetchedSession } = {} }) => {
      try {
        if (localStorage.getItem('ecosentry_guest_session') === 'true') {
          setSession(createGuestSession())
          setLoading(false)
          return
        }
      } catch {}

      if (fetchedSession?.user) {
        // Verify with Supabase Auth server that the session token remains valid
        const { data: { user: verifiedUser }, error } = await supabase.auth.getUser().catch(() => ({ data: { user: null }, error: true }))
        if (verifiedUser && !error) {
          setSession(fetchedSession)
        } else {
          setSession(null)
        }
      } else {
        setSession(null)
      }
      setLoading(false)
    })

    // 3. Listen to auth state transitions dynamically
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, newSession) => {
      try {
        if (localStorage.getItem('ecosentry_guest_session') === 'true') {
          return
        }
      } catch {}

      if (event === 'SIGNED_OUT' || !newSession) {
        setSession(null)
      } else if (newSession) {
        setSession(newSession)
      }
      setLoading(false)
    })

    return () => subscription.unsubscribe()
  }, [])

    useEffect(() => {
    if (!isSupabaseConfigured) return;
    async function testConnection() {
      try {
        const { data, error } = await supabase.from('nodes').select('*');
        if (error) {
          console.error('Supabase Connection Error:', error.message);
        } else {
          console.log('Successfully connected to Supabase! Nodes:', data);
        }
      } catch (err) {
        console.error('Supabase Connection Error:', err?.message || err);
      }
    }
    testConnection();
  }, []);

  // Centralized Application State (persisted so sensor status doesn't reset)
  const [sensors, setSensors] = useState(() => {
    try {
      const saved = localStorage.getItem('ecosentry_sensors')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      }
    } catch (e) {
      console.warn('Failed to parse saved sensors:', e)
    }
    return INITIAL_SENSORS
  })

  // Centralized Acoustic Mesh Sensors State (28 acoustic nodes)
  const [meshSensors, setMeshSensors] = useState(() =>
    generateSensorTopology(28, DEFAULT_COMMUNICATION_RANGE, DEFAULT_ACOUSTIC_RANGE)
  )

  // Primary Base Station State
  const [baseStation, setBaseStation] = useState(() => getBaseStation())

  // Active Mesh Telemetry Packets
  const [packets, setPackets] = useState([])

  // Derive RBAC role: 'RANGER' | 'GUEST'
  const currentRole = useMemo(() => getRoleFromSession(session), [session])

  // Persistent Ranger Email Notification Mode (Default: 'DISABLED' per system requirement)
  const [rangerEmailMode, setRangerEmailMode] = useState(() => {
    try {
      const saved = localStorage.getItem('ecosentry_ranger_email_mode')
      if (saved && Object.values(EMAIL_NOTIFICATION_MODES).includes(saved)) {
        return saved
      }
      const legacySaved = localStorage.getItem('ecosentry_email_notification_mode')
      if (legacySaved && Object.values(EMAIL_NOTIFICATION_MODES).includes(legacySaved)) {
        return legacySaved
      }
    } catch (e) {
      console.warn('Failed to parse saved email notification mode:', e)
    }
    return EMAIL_NOTIFICATION_MODES.DISABLED
  })

  // Dynamic Email Notification Mode Enforcing RBAC
  // Guest sessions MUST ALWAYS be DISABLED. They can never enable or transmit emails.
  const emailNotificationMode = useMemo(() => {
    if (currentRole === ROLES.GUEST) {
      return EMAIL_NOTIFICATION_MODES.DISABLED
    }
    return rangerEmailMode
  }, [currentRole, rangerEmailMode])

  // Secure Setter for Email Notification Mode (RBAC gated to RANGER only)
  const handleSetEmailNotificationMode = useCallback((newMode) => {
    if (currentRole !== ROLES.RANGER) {
      console.warn('[EcoSentry RBAC] Unauthorized attempt to modify email notification mode by role:', currentRole)
      return
    }
    if (!Object.values(EMAIL_NOTIFICATION_MODES).includes(newMode)) return
    setRangerEmailMode(newMode)
    try {
      localStorage.setItem('ecosentry_ranger_email_mode', newMode)
      localStorage.setItem('ecosentry_email_notification_mode', newMode)
    } catch (e) {
      console.warn('Failed to persist email notification mode:', e)
    }
  }, [currentRole])

  // Authentication & Session State Handlers
  const handleRangerSuccess = useCallback((newSession) => {
    try {
      localStorage.removeItem('ecosentry_guest_session')
    } catch {}
    setSession(newSession)
  }, [])

  const handleGuestLogin = useCallback(() => {
    try {
      localStorage.setItem('ecosentry_guest_session', 'true')
      localStorage.removeItem('ecosentry_ranger_email_mode')
      localStorage.removeItem('ecosentry_email_notification_mode')
    } catch {}
    setRangerEmailMode(EMAIL_NOTIFICATION_MODES.DISABLED)
    const guestSession = createGuestSession()
    setSession(guestSession)
  }, [])

  const handleLogout = useCallback(async () => {
    try {
      localStorage.removeItem('ecosentry_guest_session')
      localStorage.removeItem('ecosentry_ranger_email_mode')
      localStorage.removeItem('ecosentry_email_notification_mode')
      await supabase.auth.signOut().catch(() => {})
    } catch (err) {
      console.warn('Error during logout:', err)
    }
    setSession(null)
    setRangerEmailMode(EMAIL_NOTIFICATION_MODES.DISABLED)
  }, [])

  // Base Station Packet Arrival Toast Notification
  const [baseDeliveryToast, setBaseDeliveryToast] = useState(null)
  const deliveredMessageIdsRef = useRef(new Set())

  // Persist email notification mode to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('ecosentry_email_notification_mode', emailNotificationMode)
    } catch (e) {
      console.warn('Failed to save email notification mode:', e)
    }
  }, [emailNotificationMode])

  // Auto-dismiss base delivery toast after 6 seconds
  useEffect(() => {
    if (!baseDeliveryToast) return
    const timer = setTimeout(() => setBaseDeliveryToast(null), 6000)
    return () => clearTimeout(timer)
  }, [baseDeliveryToast])
  
  // Persisted Events State with localStorage
  const [events, setEvents] = useState(() => {
    try {
      const saved = localStorage.getItem('ecosentry_events')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      }
    } catch (e) {
      console.warn('Failed to parse saved events:', e)
    }
    return INITIAL_EVENTS
  })

  // Persisted Custom Toolbox Incident Types
  const [customToolboxItems, setCustomToolboxItems] = useState(() => {
    try {
      const saved = localStorage.getItem('ecosentry_custom_event_types')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed)) return parsed
      }
    } catch (e) {
      console.warn('Failed to parse custom event types:', e)
    }
    return []
  })

  const [activeNav, setActiveNav] = useState('overview') // 'overview', 'map', 'threats', 'history', 'sensors', 'wildlife', 'analytics', 'settings'
  const [selectedZone, setSelectedZone] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedItem, setSelectedItem] = useState(null) // Modal / inspector item
  const [repositionTarget, setRepositionTarget] = useState(null) // Incident being moved on map
  const [focusTarget, setFocusTarget] = useState(null) // 3D Camera target for "View in 3D"

  // Persist sensors to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('ecosentry_sensors', JSON.stringify(sensors))
    } catch (e) {
      console.warn('Failed to save sensors:', e)
    }
  }, [sensors])

  // Sync persisted threat_alerts from Supabase on startup so DB state never resets
  useEffect(() => {
    initWebVitalsCollection()
    loadThirdPartyAnalytics()
  }, [])

  useEffect(() => {
    if (session) {
      trackPageView(activeNav)
    }
  }, [activeNav, session])

  useEffect(() => {
    if (!isSupabaseConfigured) return
    let cancelled = false

    async function syncAlertsFromDatabase() {
      const dbRows = await fetchThreatAlerts()
      if (cancelled || !Array.isArray(dbRows) || dbRows.length === 0) return

      setEvents((prev) => {
        const syncedDbEvents = dbRows.map((row) => mapDbAlertToEvent(row))
        const preservedNonDbEvents = prev.filter(
          (evt) => evt.category !== 'threat' && !evt.supabaseId
        )

        return [...syncedDbEvents, ...preservedNonDbEvents]
      })
    }

    syncAlertsFromDatabase()
    return () => {
      cancelled = true
    }
  }, [])

  // Persist events to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('ecosentry_events', JSON.stringify(events))
    } catch (e) {
      console.warn('Failed to save events:', e)
    }
  }, [events])

  // Persist custom toolbox templates to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('ecosentry_custom_event_types', JSON.stringify(customToolboxItems))
    } catch (e) {
      console.warn('Failed to save custom event types:', e)
    }
  }, [customToolboxItems])

  // Calculate dynamic statistics strictly from current state (no hardcoding)
  const stats = useMemo(() => {
    return calculateDashboardStats(sensors, events)
  }, [sensors, events])

  // Acknowledge Action: Updates event status from 'active' to 'acknowledged' (and syncs to Supabase)
  const handleAcknowledge = (eventId) => {
    let targetSupabaseId = null
    setEvents((prev) =>
      prev.map((e) => {
        if (e.id === eventId) {
          targetSupabaseId = e.supabaseId || null
          return { ...e, status: 'acknowledged' }
        }
        return e
      })
    )
    if (targetSupabaseId) {
      updateThreatAlertStatus(targetSupabaseId, 'acknowledged')
    }
  }

  // Resolve Action: Updates event status to 'resolved' (and syncs to Supabase)
  const handleResolve = (eventId) => {
    let targetSupabaseId = null
    setEvents((prev) =>
      prev.map((e) => {
        if (e.id === eventId) {
          targetSupabaseId = e.supabaseId || null
          return { ...e, status: 'resolved' }
        }
        return e
      })
    )
    if (targetSupabaseId) {
      updateThreatAlertStatus(targetSupabaseId, 'resolved')
    }
  }

  // Sensor Disconnect / Reconnect Simulation Control
  const handleToggleSensor = (sensorId) => {
    const target = sensors.find((s) => s.id === sensorId)
    if (!target) return

    const willBeOnline = target.status === 'offline'

    // Update sensor registry
    setSensors((prev) =>
      prev.map((s) => {
        if (s.id !== sensorId) return s
        return {
          ...s,
          status: willBeOnline ? 'online' : 'offline',
          battery: willBeOnline ? 92 : 12,
          signalStrength: willBeOnline ? '94%' : '0%',
          solarCharging: willBeOnline,
          lastPing: willBeOnline ? 'Just now (Reconnected)' : 'Telemetry Timeout (Offline)'
        }
      })
    )

    // Synchronize system events
    if (!willBeOnline) {
      // Disconnecting: log isolated hardware telemetry failure (separate from poaching threats)
      const newFailure = {
        id: `EVT-FAIL-${Date.now().toString().slice(-4)}`,
        type: 'sensor_failure',
        category: 'system',
        title: `Sensor Telemetry Loss: ${sensorId}`,
        description: `Heartbeat watchdog triggered for ${sensorId} (${target.name}). Telemetry transmission interrupted.`,
        sensorId: sensorId,
        sensorType: target.type,
        zoneId: target.zoneId,
        zoneName: target.zoneName,
        coordinates: target.coordinates,
        timestamp: formatLocalTimestamp(),
        timeAgo: 'Just now',
        confidence: null,
        priority: 'medium',
        status: 'active',
        isSimulated: true,
        disclaimer: 'Simulated hardware event: packet transmission timeout. Sensor failure does not signify a poaching incident.'
      }
      setEvents((prev) => [newFailure, ...prev])
    } else {
      // Reconnecting: resolve open failure events for this sensor
      setEvents((prev) =>
        prev.map((e) =>
          e.sensorId === sensorId && e.type === 'sensor_failure' && e.status !== 'resolved'
            ? { ...e, status: 'resolved', timeAgo: 'Resolved just now' }
            : e
        )
      )
    }
  }

  // Demonstration trigger: Simulate a new incident on demand
  const handleSimulateIncident = async () => {
    const newInc = generateRandomDemoIncident(sensors)
    setEvents((prev) => [newInc, ...prev])

    // 🚀 3. PERSIST TO SUPABASE DATABASE HERE:
    const inserted = await recordThreatAlert({
      sensorId: newInc.sensorId || 'NODE-01',
      threatType: newInc.type || 'Chainsaw',
      confidence: newInc.confidence || 0.95,
      location: newInc.location || 'Grid Alpha'
    })
    if (Array.isArray(inserted) && inserted[0]?.id) {
      setEvents((prev) =>
        prev.map((evt) =>
          evt.id === newInc.id ? { ...evt, supabaseId: inserted[0].id } : evt
        )
      )
    }
  }

  // Marker click from the 3D Forest Map
  const handleSelectMarker = (marker) => {
    setSelectedItem(marker)
  }

  // Inspect event from tables or alert list
  const handleInspectEvent = (evt) => {
    setSelectedItem({ itemType: 'event', data: evt })
  }

  // Inspect sensor specs from sensor view
  const handleInspectSensor = (sensor) => {
    setSelectedItem({ itemType: 'sensor', data: sensor })
  }

  // "View in 3D" action from Threat Alerts: focus the map on the alert's zone and open its details
  const handleViewOnMap = (alertItem) => {
    if (activeNav !== 'overview' && activeNav !== 'map') {
      setActiveNav('overview')
    }
    if (alertItem.zoneId) {
      setSelectedZone(alertItem.zoneId)
    }
    if (alertItem.coordinates) {
      setFocusTarget({
        x: alertItem.coordinates.x,
        y: alertItem.coordinates.y,
        id: alertItem.id,
        timestamp: Date.now()
      })
    }
    setSelectedItem({ itemType: 'event', data: alertItem })
  }

  // Handle Packet Arrival at Base Station
  const handlePacketDeliveredAtBase = useCallback(async (deliveredPkt) => {
    const pktId = deliveredPkt.messageId || deliveredPkt.id
    if (deliveredMessageIdsRef.current.has(pktId)) {
      return // Single delivery guarantee: never deliver or trigger emails twice
    }
    deliveredMessageIdsRef.current.add(pktId)

    // 1. Update Base Station telemetry
    setBaseStation((prev) => ({
      ...prev,
      packetsDelivered: (prev.packetsDelivered || 0) + 1,
      packetsReceived: (prev.packetsReceived || 0) + 1
    }))

    // 2. Remove delivered message from any sensor messageQueue
    setMeshSensors((prevSensors) =>
      prevSensors.map((s) => {
        if (!s.messageQueue || s.messageQueue.length === 0) return s
        const nextQ = s.messageQueue.filter(
          (m) => (m.messageId || m.id) !== pktId && m.incidentId !== deliveredPkt.incidentId
        )
        return nextQ.length !== s.messageQueue.length ? { ...s, messageQueue: nextQ } : s
      })
    )

    // 3. Mark incident as DELIVERED in state
    let targetIncident = null
    setEvents((prev) => {
      return prev.map((e) => {
        if (e.id === deliveredPkt.incidentId || e.packetId === deliveredPkt.id || e.id === pktId) {
          targetIncident = {
            ...e,
            deliveryStatus: 'DELIVERED',
            transmissionStatus: 'DELIVERED',
            deliveredAt: new Date().toISOString()
          }
          return targetIncident
        }
        return e
      })
    })

    // 4. Email Notification Workflow based on selected mode
    if (currentRole === ROLES.GUEST) {
      setBaseDeliveryToast({
        incidentId: deliveredPkt.incidentId,
        title: `BASE STATION RECEIVED PACKET ${deliveredPkt.id}`,
        message: 'EMAIL NOTIFICATIONS DISABLED — GUEST MODE'
      })
    } else if (emailNotificationMode === EMAIL_NOTIFICATION_MODES.AFTER_BASE_STATION) {
      const incId = deliveredPkt.incidentId || 'INCIDENT'

      setBaseDeliveryToast({
        incidentId: incId,
        title: `BASE STATION RECEIVED INCIDENT ${incId}`,
        message: 'EMAIL NOTIFICATION SENT'
      })

      // Send the email notification
      const incToSend = targetIncident || {
        id: incId,
        title: 'Acoustic Incident Report',
        priority: 'high',
        deliveryStatus: 'DELIVERED'
      }

      try {
        const emailRes = await sendIncidentEmailNotification(incToSend, emailNotificationMode, currentRole)
        setEvents((prev) =>
          prev.map((e) =>
            e.id === incToSend.id
              ? {
                  ...e,
                  emailNotificationStatus: emailRes.success ? 'EMAIL SENT' : 'EMAIL FAILED'
                }
              : e
          )
        )
      } catch (err) {
        console.error('[EcoSentry] Base-station-confirmed email dispatch error:', err)
      }
    } else {
      setBaseDeliveryToast({
        incidentId: deliveredPkt.incidentId,
        title: `BASE STATION RECEIVED PACKET ${deliveredPkt.id}`,
        message:
          emailNotificationMode === EMAIL_NOTIFICATION_MODES.DISABLED
            ? 'NOTIFICATIONS DISABLED'
            : 'PACKET DELIVERY CONFIRMED'
      })
    }
  }, [emailNotificationMode, currentRole])
  
  // Top-Level Mesh Packet Propagation Loop (Steps packets when not on tactical view)
  const lastPacketTimeRef = useRef(null)

  useEffect(() => {
    let animId
    lastPacketTimeRef.current = performance.now()

    const loop = (currentTime) => {
      const last = lastPacketTimeRef.current || currentTime
      const delta = (currentTime - last) / 1000
      lastPacketTimeRef.current = currentTime

      if (activeNav !== 'tactical' && delta > 0 && delta < 0.25) {
        setPackets((prevPackets) => {
          if (!prevPackets || prevPackets.length === 0) return prevPackets

          let hasChanges = false
          const nextPackets = prevPackets.map((pkt) => {
            if (pkt.status !== 'in_transit' && pkt.status !== 'rerouting') return pkt

            hasChanges = true
            const clone = { ...pkt }
            const stepResult = stepMeshPacket(clone, delta, 1.0, (deliveredPkt) => {
              handlePacketDeliveredAtBase(deliveredPkt)
            })

            return stepResult.packet
          })

          return hasChanges ? nextPackets : prevPackets
        })
      }

      animId = requestAnimationFrame(loop)
    }

    animId = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(animId)
  }, [activeNav, handlePacketDeliveredAtBase])

  // Incident Placement Handlers (Drag-and-Drop system & Acoustic Simulation)
  const handleAddIncident = async (incomingIncident) => {
    let incidentToSave = { ...incomingIncident }

    // If not already fused, evaluate acoustic hearing range across operational acoustic nodes
    if (!incidentToSave.isAcousticFused && (incidentToSave.worldPosition || (incidentToSave.coordinates?.x !== undefined && incidentToSave.coordinates?.y !== undefined))) {
      const detectionResult = detectAcousticEvent(
        meshSensors,
        incidentToSave.worldPosition || { gridX: incidentToSave.coordinates.x, gridY: incidentToSave.coordinates.y },
        incidentToSave.type || 'gunshot_sound'
      )

      if (detectionResult.heard && detectionResult.detectionCount > 0) {
        const localization = estimateSourceLocation(detectionResult.detections)
        const base = baseStation || getBaseStation()
        const currentGraph = buildMeshGraph(meshSensors, base)
        const selection = selectPacketOriginator(detectionResult.detections, currentGraph)
        const bestOriginator = selection.originatingSensorId
        const bestRoute = selection.route

        incidentToSave = {
          ...incidentToSave,
          isAcousticFused: true,
          detectionCount: detectionResult.detectionCount,
          detectingSensors: detectionResult.detectingSensorIds,
          uncertaintyRadius: localization.uncertaintyRadius,
          localizationMethod: localization.method,
          confidence: localization.confidence,
          estimatedPosition: localization.estimatedPosition,
          packetId: `PKT-${Date.now().toString().slice(-4)}`,
          nearestSensorId: selection.nearestSensorId,
          nearestSensorDistance: selection.nearestSensorDistance,
          originatingSensorId: bestOriginator,
          originSensorDistance: selection.originSensorDistance,
          bypassedNearestSensor: selection.bypassedNearestSensor,
          bypassReason: selection.bypassReason,
          otherDetectingSensors: selection.otherDetectingSensors,
          routeToBasestation: bestRoute.path,
          routeCost: bestRoute.totalCost !== Infinity ? bestRoute.totalCost : 0,
          transmissionStatus: bestRoute.reachable ? 'in_transit' : 'queued',
          deliveryStatus: bestRoute.reachable ? 'in_transit' : 'queued',
          emailNotificationStatus:
            currentRole === ROLES.GUEST
              ? 'DISABLED (GUEST)'
              : emailNotificationMode === EMAIL_NOTIFICATION_MODES.IMMEDIATE
              ? 'SENDING'
              : emailNotificationMode === EMAIL_NOTIFICATION_MODES.DISABLED
              ? 'DISABLED'
              : 'PENDING_BASE_CONFIRMATION'
        }

        // Spawn packet / Store-and-Forward message into mesh network
        const newPacket = createMeshPacket(
          incidentToSave.packetId,
          incidentToSave.id,
          bestOriginator,
          bestRoute.reachable ? bestRoute.path : [],
          bestRoute.totalCost !== Infinity ? bestRoute.totalCost : 0,
          incidentToSave
        )

        if (bestRoute.reachable && bestRoute.path.length > 1) {
          setPackets((prev) => [newPacket, ...prev.slice(0, 15)])
        } else {
          // Store-and-Forward: Buffer message into originating sensor's local queue!
          newPacket.status = 'queued'
          newPacket.rerouteReason = selection.bypassReason || 'No route to BASE (buffered in local sensor queue)'

          setMeshSensors((prevSensors) =>
            prevSensors.map((s) => {
              if (s.id !== bestOriginator) return s
              const enq = enqueueMessageAtSensor(s, newPacket)
              return enq.sensor
            })
          )
          setPackets((prev) => [newPacket, ...prev.slice(0, 15)])
        }
      } else {
        incidentToSave = {
          ...incidentToSave,
          detectionCount: 0,
          detectingSensors: [],
          transmissionStatus: 'manual_unrouted',
          deliveryStatus: 'unrouted',
          disclaimer: 'Manual incident placement. Coordinates were outside the acoustic hearing range of all operational sensors.',
          emailNotificationStatus:
            currentRole === ROLES.GUEST
              ? 'DISABLED (GUEST)'
              : emailNotificationMode === EMAIL_NOTIFICATION_MODES.IMMEDIATE
              ? 'SENDING'
              : emailNotificationMode === EMAIL_NOTIFICATION_MODES.DISABLED
              ? 'DISABLED'
              : 'UNROUTED'
        }
      }
    } else if (incidentToSave.isAcousticFused && incidentToSave.routeToBasestation?.length > 1) {
      // Spawn packet for incident generated from TacticalRoutingView
      const newPacket = createMeshPacket(
        incidentToSave.packetId,
        incidentToSave.id,
        incidentToSave.originatingSensorId,
        incidentToSave.routeToBasestation,
        incidentToSave.routeCost || 20
      )
      setPackets((prev) => [newPacket, ...prev.slice(0, 15)])
    }

    // 1. Immediately append to state to update UI, map markers, alerts, and trigger localStorage persistence
    setEvents((prev) => [incidentToSave, ...prev])
    // ==========================================
    // 🚀 INSERT SUPABASE PERSISTENCE RIGHT HERE:
    // ==========================================
    try {
      const inserted = await recordThreatAlert({
        sensorId: incidentToSave.originatingSensorId || incidentToSave.nearestSensorId || 'NODE-01',
        threatType: incidentToSave.type || 'Poaching / Acoustic Threat',
        confidence: incidentToSave.confidence || 0.85,
        location: incidentToSave.location || `Grid X:${incidentToSave.coordinates?.x || 0}, Y:${incidentToSave.coordinates?.y || 0}`
      })
      if (inserted?.[0]?.id) {
        const dbId = inserted[0].id
        incidentToSave = { ...incidentToSave, supabaseId: dbId }
        setEvents((prev) =>
          prev.map((e) => (e.id === incidentToSave.id ? { ...e, supabaseId: dbId } : e))
        )
      }
    } catch (dbErr) {
      console.error('Failed to sync threat alert to Supabase:', dbErr)
    }

    // 2. IMMEDIATE MODE: Dispatch email now
    if (currentRole === ROLES.RANGER && emailNotificationMode === EMAIL_NOTIFICATION_MODES.IMMEDIATE) {
      try {
        const emailResult = await sendIncidentEmailNotification(incidentToSave, emailNotificationMode, currentRole)
        setEvents((prev) =>
          prev.map((e) =>
            e.id === incidentToSave.id
              ? { ...e, emailNotificationStatus: emailResult.success ? 'EMAIL SENT' : 'EMAIL FAILED' }
              : e
          )
        )
        return { ...emailResult, incident: incidentToSave }
      } catch (err) {
        console.error('[EcoSentry] Unexpected error during immediate email dispatch:', err)
        return { success: false, reason: 'exception', error: err, incident: incidentToSave }
      }
    }

    // 3. AFTER BASE STATION RECEIVES PACKET or DISABLED:
    // Email is NOT sent at incident creation! It is sent ONLY after the packet reaches BASE.
    return {
      success: true,
      pending: emailNotificationMode === EMAIL_NOTIFICATION_MODES.AFTER_BASE_STATION,
      mode: emailNotificationMode,
      incident: incidentToSave
    }
  }

  const handleEditIncident = (updatedIncident) => {
    setEvents((prev) =>
      prev.map((e) => (e.id === updatedIncident.id ? { ...e, ...updatedIncident } : e))
    )
    if (selectedItem?.data?.id === updatedIncident.id) {
      setSelectedItem({
        itemType: 'event',
        data: { ...selectedItem.data, ...updatedIncident }
      })
    }
  }

  const handleRepositionIncident = (eventId, newCoords) => {
    setEvents((prev) =>
      prev.map((e) => {
        if (e.id !== eventId) return e
        return {
          ...e,
          zoneId: newCoords.zoneId,
          zoneName: newCoords.zoneName,
          coordinates: {
            ...e.coordinates,
            x: newCoords.x,
            y: newCoords.y,
            simulatedLat: newCoords.simulatedLat,
            simulatedLng: newCoords.simulatedLng
          }
        }
      })
    )
    if (selectedItem?.data?.id === eventId) {
      setSelectedItem((prev) => {
        if (!prev) return null
        return {
          ...prev,
          data: {
            ...prev.data,
            zoneId: newCoords.zoneId,
            zoneName: newCoords.zoneName,
            coordinates: {
              ...prev.data.coordinates,
              x: newCoords.x,
              y: newCoords.y,
              simulatedLat: newCoords.simulatedLat,
              simulatedLng: newCoords.simulatedLng
            }
          }
        }
      })
    }
  }
 
  const handleDeleteIncident = (eventId) => {
    setEvents((prev) => prev.filter((e) => e.id !== eventId))
    if (selectedItem?.data?.id === eventId) {
      setSelectedItem(null)
    }
  }

  const handleAddCustomToolboxItem = (item) => {
    setCustomToolboxItems((prev) => [item, ...prev])
  }

  const handleDeleteCustomToolboxItem = (itemId) => {
    setCustomToolboxItems((prev) => prev.filter((it) => it.id !== itemId))
  }

  const handleStartRepositionFromModal = (eventData) => {
    if (activeNav !== 'overview' && activeNav !== 'map') {
      setActiveNav('overview')
    }
    setRepositionTarget(eventData)
  }

  // Export summary action (downloads reserve operations audit JSON)
  const handleExportSummary = () => {
    const summaryData = {
      platform: 'EcoSentry Wildlife Intelligence',
      exportTimestamp: new Date().toISOString(),
      operationalStats: stats,
      activeIncidents: events.filter((e) => e.status === 'active'),
      sensorsSummary: sensors.map((s) => ({
        id: s.id,
        name: s.name,
        type: s.type,
        status: s.status,
        battery: s.battery,
        zone: s.zoneName
      }))
    }
    const blob = new Blob([JSON.stringify(summaryData, null, 2)], {
      type: 'application/json'
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `ecosentry-operations-summary-${formatLocalDate()}.json`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  if (loading) {
    return (
      <div className="ecosentry-init-loading-screen" role="status" aria-live="polite">
        <div className="init-loading-card">
          <div className="init-shield-glow">
            <Shield size={28} style={{ color: '#00f0ff' }} />
          </div>
          <span className="init-loading-title">ECOSENTRY // GRID INITIALIZATION</span>
          <div className="init-loading-bar-track">
            <div className="init-loading-bar-fill" />
          </div>
          <span className="init-loading-subtitle">Synchronizing mesh nodes &amp; telemetry beacons...</span>
        </div>
      </div>
    )
  }

  if (!session) {
    return (
      <Login
        onRangerSuccess={handleRangerSuccess}
        onGuestLogin={handleGuestLogin}
      />
    )
  }

  return (
    <div className={`dashboard-container ${activeNav === 'tactical' ? 'tactical-mode-active' : ''} ${isEnteringDashboard ? 'dashboard-entrance-animate' : ''}`}>
      {/* 1. ENTERPRISE SIDEBAR NAVIGATION (Hidden in Tactical Mode for full-screen immersion) */}
      {activeNav !== 'tactical' && (
        <Sidebar
          activeNav={activeNav}
          setActiveNav={setActiveNav}
          stats={stats}
        />
      )}

      <div className={`main-wrapper ${activeNav === 'tactical' ? 'tactical-wrapper-active' : ''}`}>
        {/* 2. MINIMAL TOP HEADER */}
        <TopNav
          activeNav={activeNav}
          selectedZone={selectedZone}
          setSelectedZone={setSelectedZone}
          zones={SIMULATED_ZONES}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          onSimulateIncident={handleSimulateIncident}
          stats={stats}
          onOpenNotifications={() => setActiveNav('threats')}
          onNavigateToOverview={() => setActiveNav('overview')}
          currentRole={currentRole}
          onLogout={handleLogout}
        />

        {/* 3. MAIN DASHBOARD CONTENT */}
        <main className={`content-body ${activeNav === 'tactical' ? 'content-body-tactical' : ''}`}>
          {/* TAB: OVERVIEW (Default Security Command Center) */}
          {activeNav === 'overview' && (
            <div className="es-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
              {/* 1. Page Introduction Header */}
              <div className="overview-page-intro">
                <div className="intro-text-column">
                  <span className="intro-eyebrow">CIVIC TERRAIN / RESERVE OPERATIONS</span>
                  <h1 className="intro-heading">A clearer view of the reserve.</h1>
                  <p className="intro-description">
                    Reserve-wide visibility. Prioritize, verify and coordinate a response across all 4 sectors.
                  </p>
                </div>
                <div className="intro-actions-column">
                  <button
                    className="btn-export-summary es-btn-press"
                    onClick={handleExportSummary}
                    title="Export reserve operations audit report as JSON"
                  >
                    <Download size={14} />
                    <span>Export Summary</span>
                  </button>
                </div>
              </div>

              {/* 2. Simulation & Verification Amber Notice Banner */}
              <div className="demo-alert-banner">
                <AlertTriangle size={15} className="demo-banner-icon" />
                <div className="demo-banner-text">
                  <strong>DEMO / SIMULATED DATA</strong> — Acoustic and optical matches are unverified, not proof of poaching. Ground-ranger verification is required before operational dispatch.
                </div>
              </div>

              {/* 3. Row of 5 Compact Overview KPI Cards */}
              <OverviewCards
                stats={stats}
                onSelectCardTab={(tab) => setActiveNav(tab)}
              />

              {/* 4. Upper Workspace: 3D Forest Surveillance (~2/3) & Incident Response (~1/3) */}
              <div className="overview-middle-layout">
                <ForestMapContainer
                  zones={SIMULATED_ZONES}
                  trails={ANIMAL_TRAILS}
                  sensors={sensors}
                  events={events}
                  selectedZone={selectedZone}
                  setSelectedZone={setSelectedZone}
                  selectedItem={selectedItem}
                  onSelectMarker={handleSelectMarker}
                  onAddIncident={handleAddIncident}
                  onRepositionIncident={handleRepositionIncident}
                  customToolboxItems={customToolboxItems}
                  onAddCustomToolboxItem={handleAddCustomToolboxItem}
                  onDeleteCustomToolboxItem={handleDeleteCustomToolboxItem}
                  focusTarget={focusTarget}
                  repositionTarget={repositionTarget}
                  onClearRepositionTarget={() => setRepositionTarget(null)}
                  onNavigateToTactical={() => setActiveNav('tactical')}
                  emailNotificationMode={emailNotificationMode}
                />

                <ThreatAlertsPanel
                  events={events}
                  zones={SIMULATED_ZONES}
                  onAcknowledge={handleAcknowledge}
                  onResolve={handleResolve}
                  onInspectEvent={handleInspectEvent}
                  onViewOnMap={handleViewOnMap}
                />
              </div>

              {/* 5. Lower Workspace: Sensor Network Health & Wildlife Sightings Table */}
              <div className="overview-lower-layout">
                <SensorHealthPanel
                  stats={stats}
                  sensors={sensors}
                  onNavigateToSensors={() => setActiveNav('sensors')}
                  onToggleSensor={handleToggleSensor}
                />

                <WildlifeSummaryTable
                  events={events}
                  zones={SIMULATED_ZONES}
                  onNavigateToWildlife={() => setActiveNav('wildlife')}
                  onInspectEvent={handleInspectEvent}
                />
              </div>

              {/* 6. Restrained Enterprise Footer Disclaimer */}
              <footer className="overview-footer-disclaimer">
                <span>EcoSentry Wildlife Intelligence Platform • Simulated telemetry &amp; acoustic classifications for academic demonstration.</span>
                <span className="footer-coords">Simulated Datum: WGS84 • 12.450°N, 76.140°E</span>
              </footer>
            </div>
          )}

          {/* TAB: 3D FOREST MAP (Expanded View) */}
          {activeNav === 'map' && (
            <div className="es-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: '16px', flex: 1, minHeight: 0 }}>
              <ForestMapContainer
                zones={SIMULATED_ZONES}
                trails={ANIMAL_TRAILS}
                sensors={sensors}
                events={events}
                selectedZone={selectedZone}
                setSelectedZone={setSelectedZone}
                selectedItem={selectedItem}
                onSelectMarker={handleSelectMarker}
                isDedicatedPage={true}
                onAddIncident={handleAddIncident}
                onRepositionIncident={handleRepositionIncident}
                customToolboxItems={customToolboxItems}
                onAddCustomToolboxItem={handleAddCustomToolboxItem}
                onDeleteCustomToolboxItem={handleDeleteCustomToolboxItem}
                focusTarget={focusTarget}
                repositionTarget={repositionTarget}
                onClearRepositionTarget={() => setRepositionTarget(null)}
                onNavigateToTactical={() => setActiveNav('tactical')}
                emailNotificationMode={emailNotificationMode}
              />
            </div>
          )}

          {/* TAB: TACTICAL ROUTING & MESH NETWORK MAP */}
          {activeNav === 'tactical' && (
            <div className="tactical-fullscreen-wrapper es-page-enter">
              <TacticalRoutingView
                sensors={meshSensors}
                setSensors={setMeshSensors}
                baseStation={baseStation}
                setBaseStation={setBaseStation}
                packets={packets}
                setPackets={setPackets}
                emailNotificationMode={emailNotificationMode}
                onChangeEmailMode={handleSetEmailNotificationMode}
                events={events}
                customToolboxItems={customToolboxItems}
                onAddCustomToolboxItem={handleAddCustomToolboxItem}
                onDeleteCustomToolboxItem={handleDeleteCustomToolboxItem}
                onAddIncident={handleAddIncident}
                onPacketDelivered={handlePacketDeliveredAtBase}
                onSwitchToForestMap={() => setActiveNav('map')}
                onNavigateToOverview={() => setActiveNav('overview')}
                currentRole={currentRole}
                onLogout={handleLogout}
              />
            </div>
          )}

          {/* TAB: THREAT ALERTS */}
          {activeNav === 'threats' && (
            <div className="es-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <OverviewCards
                stats={stats}
                onSelectCardTab={(tab) => setActiveNav(tab)}
              />
              <ThreatAlertsPanel
                events={events}
                zones={SIMULATED_ZONES}
                onAcknowledge={handleAcknowledge}
                onResolve={handleResolve}
                onInspectEvent={handleInspectEvent}
                onViewOnMap={handleViewOnMap}
              />
            </div>
          )}

          {/* TAB: INCIDENT HISTORY */}
          {activeNav === 'history' && (
            <div className="es-page-enter">
              <IncidentHistoryTable
                events={events}
                zones={SIMULATED_ZONES}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                onAcknowledge={handleAcknowledge}
                onResolve={handleResolve}
                onInspectEvent={handleInspectEvent}
              />
            </div>
          )}

          {/* TAB: SENSOR MANAGEMENT */}
          {activeNav === 'sensors' && (
            <div className="es-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <OverviewCards
                stats={stats}
                onSelectCardTab={(tab) => setActiveNav(tab)}
              />
              <SensorManagementView
                sensors={sensors}
                zones={SIMULATED_ZONES}
                onToggleSensor={handleToggleSensor}
                onInspectSensor={handleInspectSensor}
              />
            </div>
          )}

          {/* TAB: WILDLIFE DETECTIONS */}
          {activeNav === 'wildlife' && (
            <div className="es-page-enter">
              <WildlifeDetectionsView
                events={events}
                zones={SIMULATED_ZONES}
                onInspectEvent={handleInspectEvent}
                onViewOnMap={handleViewOnMap}
              />
            </div>
          )}

          {/* TAB: OPERATIONS ANALYTICS */}
          {activeNav === 'analytics' && (
            <div className="es-page-enter">
              <AnalyticsView
                stats={stats}
                events={events}
                sensors={sensors}
                zones={SIMULATED_ZONES}
              />
            </div>
          )}

          {/* TAB: SETTINGS & CALIBRATION */}
          {activeNav === 'settings' && (
            <div className="es-page-enter">
              <SettingsView
                emailNotificationMode={emailNotificationMode}
                setEmailNotificationMode={handleSetEmailNotificationMode}
                currentRole={currentRole}
              />
            </div>
          )}

          {/* TAB: PLATFORM & OPS ADMIN */}
          {activeNav === 'admin' && (
            <div className="es-page-enter">
              <AdminDashboard currentRole={currentRole} />
            </div>
          )}
        </main>
      </div>

      {/* CLICKED MARKER & SENSOR SPEC DETAIL MODAL */}
      <MarkerDetailModal
        selectedItem={selectedItem}
        onClose={() => setSelectedItem(null)}
        onAcknowledge={handleAcknowledge}
        onResolve={handleResolve}
        onToggleSensor={handleToggleSensor}
        onRepositionEvent={handleStartRepositionFromModal}
        onEditEvent={handleEditIncident}
        onDeleteEvent={handleDeleteIncident}
      />

      {/* BASE STATION PACKET RECEIPT & EMAIL SENT NOTIFICATION TOAST */}
      {baseDeliveryToast && (
        <div className="base-delivery-alert-toast es-toast-enter" role="alert">
          <div className="toast-pulse-cyan" />
          <div className="toast-content-col">
            <span className="toast-title-bold">{baseDeliveryToast.title}</span>
            <span className="toast-sub-msg">{baseDeliveryToast.message}</span>
          </div>
          <button
            className="toast-close-x"
            onClick={() => setBaseDeliveryToast(null)}
            aria-label="Dismiss toast"
          >
            x
          </button>
        </div>
      )}

      <RangerAssistant />
      <ConsentBanner />
    </div>
  )}