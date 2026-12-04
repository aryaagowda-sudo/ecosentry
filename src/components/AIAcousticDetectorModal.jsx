import React, { useState, useRef, useEffect } from 'react'
import { formatLocalTimestamp } from '../utils/timeUtils'
import {
  Mic,
  Square,
  Upload,
  Cpu,
  ShieldAlert,
  CheckCircle2,
  X,
  Volume2,
  Activity,
  AlertTriangle,
  Radio
} from 'lucide-react'
import {
  classifyAudioRecording,
  synthesizeDemoAudioBlob,
  DEFAULT_CONFIDENCE_THRESHOLD
} from '../services/audioClassifierService'
import { saveAudioEvidence } from '../services/audioEvidenceService'
import {
  getZoneFromGridCoords,
  gridToSimulatedLatLng
} from './forest3d/terrainHelper'
import { gridCoordsToWorld } from '../services/meshNetwork/distanceMath'

const CLASS_TO_EVENT_TYPE = {
  chainsaw: 'chainsaw_sound',
  gunshot: 'gunshot_sound',
  vehicle: 'vehicle_intrusion',
  human: 'human_detection'
}

const CLASS_TO_META = {
  chainsaw: { title: 'AI: Chainsaw Acoustic Signature', icon: '🪓', priority: 'critical' },
  gunshot: { title: 'AI: Gunshot Impulse Detected', icon: '🔫', priority: 'critical' },
  vehicle: { title: 'AI: Unauthorised Vehicle Engine', icon: '🚗', priority: 'high' },
  human: { title: 'AI: Human Voice / Activity', icon: '👤', priority: 'high' },
  forest: { title: 'Forest Ambience', icon: '🌿', priority: 'low' },
  other: { title: 'Other Environmental Sound', icon: '🔊', priority: 'low' },
  unknown: { title: 'Unknown / Below Threshold', icon: '❓', priority: 'low' }
}

export default function AIAcousticDetectorModal({
  isOpen,
  onClose,
  onDispatchToMesh,
  initialGridCoords = { x: 42, y: 38 }
}) {
  const [audioBlob, setAudioBlob] = useState(null)
  const [audioUrl, setAudioUrl] = useState(null)
  const [audioLabel, setAudioLabel] = useState('')
  const [isRecording, setIsRecording] = useState(false)
  const [recordSec, setRecordSec] = useState(0)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [threshold, setThreshold] = useState(DEFAULT_CONFIDENCE_THRESHOLD)
  const [aiResult, setAiResult] = useState(null)
  const [gridX, setGridX] = useState(initialGridCoords.x)
  const [gridY, setGridY] = useState(initialGridCoords.y)
  const [isDispatching, setIsDispatching] = useState(false)
  const [dispatchNotice, setDispatchNotice] = useState('')

  const fileInputRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const recordChunksRef = useRef([])
  const timerRef = useRef(null)
  const specCanvasRef = useRef(null)

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl)
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [audioUrl])

  // Render Mel/FFT spectrogram matrix onto canvas when aiResult arrives
  useEffect(() => {
    if (!aiResult?.spectrogramPreview || !specCanvasRef.current) return
    const canvas = specCanvasRef.current
    const ctx = canvas.getContext('2d')
    const matrix = aiResult.spectrogramPreview
    const cols = matrix.length
    const rows = matrix[0]?.length || 0
    if (!cols || !rows) return

    const cellW = canvas.width / cols
    const cellH = canvas.height / rows
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    for (let t = 0; t < cols; t++) {
      for (let f = 0; f < rows; f++) {
        const val = matrix[t][f]
        // Invert Y so low frequencies are at the bottom
        const y = canvas.height - (f + 1) * cellH
        const hue = 155 - val * 140 // Green/teal -> amber -> red
        const light = 14 + val * 56
        ctx.fillStyle = `hsl(${hue}, 85%, ${light}%)`
        ctx.fillRect(t * cellW, y, Math.ceil(cellW), Math.ceil(cellH))
      }
    }
  }, [aiResult])

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const loadBlob = (blob, label) => {
    if (audioUrl) URL.revokeObjectURL(audioUrl)
    const url = URL.createObjectURL(blob)
    setAudioBlob(blob)
    setAudioUrl(url)
    setAudioLabel(label)
    setAiResult(null)
    setErrorMsg('')
    setDispatchNotice('')
  }

  const handleFileChange = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    loadBlob(file, file.name)
  }

  const handleDemoSample = async (kind) => {
    const sampleFiles = {
      chainsaw: '/samples/chainsaw.wav',
      vehicle: '/samples/vehicle.wav',
      human: '/samples/human_footsteps.wav',
      gunshot: '/samples/gunshot.wav',
      forest: '/samples/forest_birds.wav'
    }
    const url = sampleFiles[kind]
    if (url) {
      try {
        const res = await fetch(url)
        if (res.ok) {
          const blob = await res.blob()
          loadBlob(blob, `${kind}_esc50.wav`)
          return
        }
      } catch {
        // Fallback to synthetic wave if offline
      }
    }
    const blob = synthesizeDemoAudioBlob(kind)
    loadBlob(blob, `sample_${kind}_16khz.wav`)
  }

  const startRecording = async () => {
    setErrorMsg('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      recordChunksRef.current = []

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data)
      }
      recorder.onstop = () => {
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        stream.getTracks().forEach((t) => t.stop())
        loadBlob(blob, `mic_capture_${new Date().toLocaleTimeString()}.webm`)
      }

      mediaRecorderRef.current = recorder
      recorder.start()
      setIsRecording(true)
      setRecordSec(0)
      timerRef.current = setInterval(() => setRecordSec((s) => s + 1), 1000)
    } catch {
      setErrorMsg('Microphone permission denied or unavailable in this browser.')
    }
  }

  const stopRecording = () => {
    if (timerRef.current) clearInterval(timerRef.current)
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    }
    setIsRecording(false)
  }

  const handleRunClassification = async () => {
    if (!audioBlob) return
    setIsAnalyzing(true)
    setErrorMsg('')
    setDispatchNotice('')
    try {
      const res = await classifyAudioRecording(audioBlob, { confidenceThreshold: threshold })
      setAiResult(res)
    } catch (err) {
      console.error('[EcoSentry AI] Classification failed:', err)
      setErrorMsg(
        'Could not load YAMNet TF.js model or decode audio. Check internet connection for TF-Hub or try a WAV file.'
      )
    } finally {
      setIsAnalyzing(false)
    }
  }

  const handleDispatch = async () => {
    if (!aiResult || !aiResult.is_threat || !audioBlob) return
    setIsDispatching(true)
    try {
      const x = Math.max(2, Math.min(98, Number(gridX) || 50))
      const y = Math.max(2, Math.min(98, Number(gridY) || 50))
      const zone = getZoneFromGridCoords(x, y)
      const latLng = gridToSimulatedLatLng(x, y)
      const worldPos = gridCoordsToWorld(x, y)

      const incidentId = `EVT-AI-${Date.now().toString().slice(-4)}`
      const evidenceId = `EVID-${incidentId}`
      const evidenceMeta = await saveAudioEvidence(evidenceId, audioBlob, {
        classification: aiResult.classification,
        confidence: aiResult.confidence,
        model_version: aiResult.model_version
      })

      const meta = CLASS_TO_META[aiResult.classification] || CLASS_TO_META.chainsaw
      const eventType = CLASS_TO_EVENT_TYPE[aiResult.classification] || 'chainsaw_sound'

      const newIncident = {
        id: incidentId,
        type: eventType,
        category: 'threat',
        title: meta.title,
        icon: meta.icon,
        description: `AI acoustic classifier (${aiResult.model_version}) identified "${aiResult.classification}" with ${Math.round(aiResult.confidence * 100)}% confidence from "${audioLabel}".`,
        priority: meta.priority,
        status: 'active',
        source: `AI Acoustic (${aiResult.model_version})`,
        zoneId: zone.id,
        zoneName: zone.name,
        coordinates: {
          x: Number(x.toFixed(1)),
          y: Number(y.toFixed(1)),
          simulatedLat: latLng.simulatedLat,
          simulatedLng: latLng.simulatedLng
        },
        worldPosition: {
          x: Number(worldPos.x.toFixed(2)),
          y: Number(worldPos.y.toFixed(2)),
          z: Number(worldPos.z.toFixed(2))
        },
        timestamp: formatLocalTimestamp(aiResult.timestamp),
        timeAgo: 'Just now',
        confidence: aiResult.confidence,
        isManual: false,
        isSimulated: true,
        evidenceId: evidenceMeta.evidenceId,
        evidenceUrl: evidenceMeta.publicUrl,
        aiPrediction: {
          classification: aiResult.classification,
          confidence: aiResult.confidence,
          alternatives: aiResult.alternatives,
          model_version: aiResult.model_version,
          timestamp: aiResult.timestamp,
          threshold_used: aiResult.threshold_used
        },
        disclaimer:
          'AI acoustic classification is real; spatial sensor distance, triangulation, and uncertainty radius are simulated until calibrated with field hardware.'
      }

      await onDispatchToMesh?.(newIncident)
      setDispatchNotice(`Dispatched ${incidentId} into mesh network & ranger alerts!`)
    } finally {
      setIsDispatching(false)
    }
  }

  const zonePreview = getZoneFromGridCoords(Number(gridX) || 50, Number(gridY) || 50)

  return (
    <div
      className="modal-overlay es-modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="modal-dialog-box es-modal-panel"
        style={{ maxWidth: 680, width: '94vw', maxHeight: '90vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="modal-dialog-header">
          <div className="modal-dialog-title">
            <Cpu size={18} style={{ color: 'var(--accent-green)' }} />
            <span>Module A — AI Acoustic Threat Detector</span>
          </div>
          <button className="btn-modal-close" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>

        <div className="modal-dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Input Controls */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <button className="btn-action-sm" onClick={() => fileInputRef.current?.click()}>
              <Upload size={13} />
              <span>Upload Audio (WAV/MP3)</span>
            </button>

            {!isRecording ? (
              <button className="btn-action-sm" onClick={startRecording}>
                <Mic size={13} />
                <span>Record Mic</span>
              </button>
            ) : (
              <button
                className="btn-action-sm"
                style={{ backgroundColor: '#FEE2E2', color: '#DC2626', borderColor: '#FCA5A5' }}
                onClick={stopRecording}
              >
                <Square size={12} />
                <span>Stop ({recordSec}s)</span>
              </button>
            )}

            <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 4 }}>Demo Clips:</span>
            {['chainsaw', 'vehicle', 'human', 'forest', 'gunshot'].map((kind) => (
              <button
                key={kind}
                className="btn-action-sm"
                style={{ fontSize: 10.5, padding: '4px 8px', textTransform: 'capitalize' }}
                onClick={() => handleDemoSample(kind)}
              >
                {kind}
              </button>
            ))}
          </div>

          {/* Loaded Audio Player & Threshold */}
          {audioUrl && (
            <div
              style={{
                padding: '10px 12px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-standard)',
                borderRadius: 8,
                display: 'flex',
                flexDirection: 'column',
                gap: 8
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Volume2 size={14} style={{ color: 'var(--accent-teal)' }} />
                  {audioLabel}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Threshold: <strong>{Math.round(threshold * 100)}%</strong>
                  </label>
                  <input
                    type="range"
                    min="0.4"
                    max="0.9"
                    step="0.05"
                    value={threshold}
                    onChange={(e) => setThreshold(Number(e.target.value))}
                    style={{ width: 90, accentColor: 'var(--accent-green)' }}
                  />
                </div>
              </div>

              <audio controls src={audioUrl} style={{ width: '100%', height: 34 }} />

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  className="btn-action-sm primary-resolve"
                  onClick={handleRunClassification}
                  disabled={isAnalyzing}
                >
                  <Activity size={13} />
                  <span>{isAnalyzing ? 'Running YAMNet TF.js...' : 'Classify Audio with AI'}</span>
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              style={{
                padding: '8px 12px',
                backgroundColor: '#FEF2F2',
                border: '1px solid #FECACA',
                color: '#B91C1C',
                borderRadius: 6,
                fontSize: 12
              }}
            >
              {errorMsg}
            </div>
          )}

          {/* AI Result & Spectrogram */}
          {aiResult && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Waveform + Spectrogram Visual */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div
                  style={{
                    padding: 8,
                    backgroundColor: '#0F172A',
                    borderRadius: 8,
                    border: '1px solid #1E293B'
                  }}
                >
                  <div style={{ fontSize: 10, color: '#94A3B8', marginBottom: 4 }}>
                    16 kHz Mono Waveform ({aiResult.duration_sec}s)
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 1, height: 64 }}>
                    {aiResult.waveformPreview.map((v, i) => (
                      <div
                        key={i}
                        style={{
                          flex: 1,
                          height: `${Math.max(4, v * 100)}%`,
                          backgroundColor: aiResult.is_threat ? '#34D399' : '#38BDF8',
                          borderRadius: 1
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    padding: 8,
                    backgroundColor: '#0F172A',
                    borderRadius: 8,
                    border: '1px solid #1E293B'
                  }}
                >
                  <div style={{ fontSize: 10, color: '#94A3B8', marginBottom: 4 }}>
                    Frequency Spectrogram (STFT Preview)
                  </div>
                  <canvas
                    ref={specCanvasRef}
                    width={260}
                    height={64}
                    style={{ width: '100%', height: 64, borderRadius: 4, display: 'block' }}
                  />
                </div>
              </div>

              {/* Classification Verdict */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 8,
                  border: `1px solid ${aiResult.is_threat ? '#FCA5A5' : '#CBD5E1'}`,
                  backgroundColor: aiResult.is_threat ? '#FEF2F2' : '#F8FAFC',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {aiResult.is_threat ? (
                    <ShieldAlert size={20} style={{ color: '#DC2626' }} />
                  ) : (
                    <CheckCircle2 size={20} style={{ color: '#16A34A' }} />
                  )}
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 800, textTransform: 'uppercase' }}>
                      {aiResult.classification} ({Math.round(aiResult.confidence * 100)}%)
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {aiResult.rejected_as_unknown
                        ? `Rejected as unknown (below ${Math.round(aiResult.threshold_used * 100)}% threshold) — No alert triggered`
                        : aiResult.is_threat
                        ? 'Confirmed Acoustic Threat — Ready for Mesh Fusion & Dispatch'
                        : 'Non-Threat Ambient Sound — Suppressed from Threat Alerts'}
                    </div>
                  </div>
                </div>
                <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                  {aiResult.model_version}
                </span>
              </div>

              {/* Structured JSON Output (A5) */}
              <pre
                style={{
                  margin: 0,
                  padding: 10,
                  backgroundColor: '#0F172A',
                  color: '#E2E8F0',
                  borderRadius: 8,
                  fontSize: 11,
                  fontFamily: 'var(--font-mono)',
                  overflowX: 'auto'
                }}
              >
                {JSON.stringify(
                  {
                    classification: aiResult.classification,
                    confidence: aiResult.confidence,
                    alternatives: aiResult.alternatives,
                    model_version: aiResult.model_version,
                    timestamp: aiResult.timestamp,
                    rejected_as_unknown: aiResult.rejected_as_unknown
                  },
                  null,
                  2
                )}
              </pre>

              {/* Simulated Sensor Coordinate & Mesh Dispatch (A6) */}
              {aiResult.is_threat && (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: '1px solid var(--border-standard)',
                    backgroundColor: 'var(--bg-surface)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 700 }}>
                    <Radio size={14} style={{ color: 'var(--accent-teal)' }} />
                    <span>Simulated Acoustic Event Location ({zonePreview.name})</span>
                  </div>

                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <label style={{ fontSize: 11 }}>
                      Grid X (0–100):
                      <input
                        type="number"
                        min="2"
                        max="98"
                        value={gridX}
                        onChange={(e) => setGridX(e.target.value)}
                        style={{ width: 64, marginLeft: 6, padding: '3px 6px' }}
                      />
                    </label>
                    <label style={{ fontSize: 11 }}>
                      Grid Y (0–100):
                      <input
                        type="number"
                        min="2"
                        max="98"
                        value={gridY}
                        onChange={(e) => setGridY(e.target.value)}
                        style={{ width: 64, marginLeft: 6, padding: '3px 6px' }}
                      />
                    </label>
                    <button
                      className="btn-action-sm primary-resolve"
                      style={{ marginLeft: 'auto' }}
                      onClick={handleDispatch}
                      disabled={isDispatching}
                    >
                      <ShieldAlert size={13} />
                      <span>{isDispatching ? 'Routing...' : 'Save Evidence & Trigger Mesh Alert'}</span>
                    </button>
                  </div>

                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <AlertTriangle size={12} style={{ color: '#D97706', flexShrink: 0 }} />
                    <span>
                      Simulated localization notice: audio classification is real ML inference; sensor hearing range and source uncertainty are simulated until calibrated with physical field sensors.
                    </span>
                  </div>
                </div>
              )}

              {dispatchNotice && (
                <div
                  style={{
                    padding: '8px 12px',
                    backgroundColor: '#ECFDF5',
                    border: '1px solid #A7F3D0',
                    color: '#065F46',
                    borderRadius: 6,
                    fontSize: 12,
                    fontWeight: 600
                  }}
                >
                  {dispatchNotice}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
