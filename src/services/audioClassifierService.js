/**
 * EcoSentry Module A - In-Browser AI Acoustic Threat Classifier
 *
 * Uses TensorFlow.js + Google's pretrained YAMNet model in the browser:
 *  - Mode 1 (Fine-tuned): Loads `/models/ecosentry-audio-v1/model.json` classifier head
 *    on top of YAMNet 1024-D embeddings (when exported from Python/Colab).
 *  - Mode 2 (Zero-shot YAMNet AudioSet): Automatically falls back to mapping YAMNet's
 *    521 AudioSet classes onto EcoSentry's 6 classes (`chainsaw`, `gunshot`, `vehicle`,
 *    `human`, `forest`, `other`) so real TensorFlow.js inference works immediately.
 *
 * Also computes 16 kHz mono resampling, waveform preview, and FFT Mel-band spectrogram
 * frames using the browser's Web Audio API.
 */

import * as tf from '@tensorflow/tfjs'

export const AUDIO_CLASSES = ['chainsaw', 'gunshot', 'vehicle', 'human', 'forest', 'other']
export const THREAT_CLASSES = new Set(['chainsaw', 'gunshot', 'vehicle', 'human'])
export const TARGET_SAMPLE_RATE = 16000
export const YAMNET_WINDOW_SAMPLES = 15600 // 0.975s at 16 kHz
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.45

const YAMNET_TFJS_URL = 'https://tfhub.dev/google/tfjs-model/yamnet/tfjs/1'
const CUSTOM_HEAD_URL = '/models/ecosentry-audio-v1/model.json'
const CUSTOM_META_URL = '/models/ecosentry-audio-v1/metadata.json'

// Verified AudioSet class index mappings from official YAMNet yamnet_class_map.csv
const AUDIOSET_GROUP_INDICES = {
  chainsaw: [341, 338], // Chainsaw, Light engine (high frequency)
  gunshot: [421, 422, 423, 424, 425, 420], // Gunshot/gunfire, Machine gun, Fusillade, Artillery fire, Cap gun, Explosion
  vehicle: [294, 295, 300, 301, 302, 307, 308, 309, 310, 311, 316, 330, 337, 342, 343, 344, 345],
  human: [0, 1, 2, 3, 4, 5, 13, 14, 15, 16, 20, 21, 22, 23, 24, 48, 65],
  forest: [106, 107, 116, 121, 122, 277, 279, 280, 281, 283, 284, 285]
}

let yamnetModelPromise = null
let customHeadPromise = null
let customMetadata = null

async function getYamnetModel() {
  if (!yamnetModelPromise) {
    yamnetModelPromise = tf.loadGraphModel(YAMNET_TFJS_URL, { fromTFHub: true }).catch((err) => {
      yamnetModelPromise = null
      throw err
    })
  }
  return yamnetModelPromise
}

async function getCustomHead() {
  if (!customHeadPromise) {
    customHeadPromise = (async () => {
      try {
        const metaRes = await fetch(CUSTOM_META_URL)
        if (!metaRes.ok) return null
        customMetadata = await metaRes.json()
        const model = await tf.loadLayersModel(CUSTOM_HEAD_URL)
        return model
      } catch {
        return null
      }
    })()
  }
  return customHeadPromise
}

/**
 * Decodes an Audio File or Blob and resamples it to 16 kHz mono Float32Array.
 * Returns waveform samples, duration, and downsampled waveform/spectrogram arrays for UI display.
 */
export async function preprocessAudioBlob(blobOrFile) {
  const arrayBuffer = await blobOrFile.arrayBuffer()
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  const decodeCtx = new AudioCtx()

  let decoded
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuffer)
  } finally {
    await decodeCtx.close().catch(() => {})
  }

  const durationSec = decoded.duration || decoded.length / decoded.sampleRate
  const targetLength = Math.max(YAMNET_WINDOW_SAMPLES, Math.ceil(durationSec * TARGET_SAMPLE_RATE))

  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext
  const offlineCtx = new OfflineCtx(1, targetLength, TARGET_SAMPLE_RATE)
  const source = offlineCtx.createBufferSource()
  source.buffer = decoded
  source.connect(offlineCtx.destination)
  source.start(0)

  const rendered = await offlineCtx.startRendering()
  const rawSamples = rendered.getChannelData(0)

  // Peak-normalize to [-1, 1]
  let peak = 0
  for (let i = 0; i < rawSamples.length; i++) {
    const abs = Math.abs(rawSamples[i])
    if (abs > peak) peak = abs
  }
  const normalized = new Float32Array(rawSamples.length)
  const scale = peak > 1e-6 ? 1.0 / peak : 1.0
  for (let i = 0; i < rawSamples.length; i++) {
    normalized[i] = rawSamples[i] * scale
  }

  // Compute UI waveform (120 bars) and STFT-like spectrogram matrix (48 time frames x 32 freq bins)
  const waveformPreview = computeWaveformPreview(normalized, 120)
  const spectrogramPreview = computeSpectrogramPreview(normalized, 48, 32)

  return {
    samples: normalized,
    sampleRate: TARGET_SAMPLE_RATE,
    durationSec: Number(durationSec.toFixed(2)),
    waveformPreview,
    spectrogramPreview
  }
}

function computeWaveformPreview(samples, bins = 120) {
  const step = Math.max(1, Math.floor(samples.length / bins))
  const out = []
  for (let b = 0; b < bins; b++) {
    const start = b * step
    let maxAbs = 0
    for (let i = start; i < Math.min(samples.length, start + step); i++) {
      const v = Math.abs(samples[i])
      if (v > maxAbs) maxAbs = v
    }
    out.push(Number(maxAbs.toFixed(3)))
  }
  return out
}

function computeSpectrogramPreview(samples, timeFrames = 48, freqBins = 32) {
  // Lightweight DFT-band energy preview for visual spectrogram rendering
  const frameLen = Math.min(512, Math.max(128, Math.floor(samples.length / timeFrames)))
  const hop = Math.max(1, Math.floor((samples.length - frameLen) / Math.max(1, timeFrames - 1)))
  const matrix = []
  let globalMax = 1e-6

  for (let t = 0; t < timeFrames; t++) {
    const offset = Math.min(samples.length - frameLen, t * hop)
    const row = new Array(freqBins).fill(0)
    for (let k = 0; k < freqBins; k++) {
      // Goertzel-like bin energy for frequency bin k+1
      const freq = ((k + 1) / freqBins) * (TARGET_SAMPLE_RATE / 2)
      const omega = (2 * Math.PI * freq) / TARGET_SAMPLE_RATE
      let real = 0
      let imag = 0
      const stride = 2
      for (let n = 0; n < frameLen; n += stride) {
        const win = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (frameLen - 1)))
        const s = samples[offset + n] * win
        real += s * Math.cos(omega * n)
        imag -= s * Math.sin(omega * n)
      }
      const mag = Math.log1p(Math.sqrt(real * real + imag * imag))
      row[k] = mag
      if (mag > globalMax) globalMax = mag
    }
    matrix.push(row)
  }

  return matrix.map((row) => row.map((v) => Number((v / globalMax).toFixed(3))))
}

function mapAudioSetToEcoSentry(scores521) {
  const rawSums = {
    chainsaw: 0,
    gunshot: 0,
    vehicle: 0,
    human: 0,
    forest: 0,
    other: 0
  }

  const assigned = new Set()
  for (const [cls, indices] of Object.entries(AUDIOSET_GROUP_INDICES)) {
    let maxScore = 0
    for (const idx of indices) {
      assigned.add(idx)
      if (scores521[idx] > maxScore) maxScore = scores521[idx]
    }
    rawSums[cls] = maxScore
  }

  let otherMax = 0
  // Exclude generic acoustic environment/noise meta-tags (494..520: Silence, White noise, Inside/Outside room)
  for (let i = 0; i < Math.min(494, scores521.length); i++) {
    if (!assigned.has(i) && scores521[i] > otherMax) {
      otherMax = scores521[i]
    }
  }
  rawSums.other = otherMax * 0.45

  const total = Object.values(rawSums).reduce((a, b) => a + b, 0) || 1
  const probs = {}
  for (const cls of AUDIO_CLASSES) {
    probs[cls] = Number((rawSums[cls] / total).toFixed(4))
  }
  return probs
}

/**
 * Runs TensorFlow.js YAMNet inference on preprocessed 16 kHz mono audio
 * and returns EcoSentry's structured prediction payload (A5).
 */
export async function classifyAudioRecording(blobOrFile, options = {}) {
  const threshold = Number(options.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD)
  const preprocessed = await preprocessAudioBlob(blobOrFile)

  let classProbs
  let modelVersion = 'yamnet-audioset-zeroshot-v1'

  const yamnet = await getYamnetModel()
  const customHead = await getCustomHead()

  const waveformTensor = tf.tensor1d(preprocessed.samples)
  try {
    // YAMNet GraphModel returns 3 tensors: scores [frames, 521], embeddings [frames, 1024], spectrogram [frames, 64].
    // Match strictly by trailing dimension so output ordering never causes a mismatch.
    const outputs = yamnet.predict(waveformTensor)
    const outputList = Array.isArray(outputs) ? outputs : Object.values(outputs || {})
    const scoresTensor =
      outputList.find((t) => t?.shape && t.shape[t.shape.length - 1] === 521) || outputList[0]
    const embeddingsTensor =
      outputList.find((t) => t?.shape && t.shape[t.shape.length - 1] === 1024) || null

    // Compute YAMNet's native 521-class AudioSet probabilities (peak-weighted for transients)
    let blendedScores
    if (scoresTensor.rank === 2) {
      const maxFrameScores = scoresTensor.max(0)
      const meanFrameScores = scoresTensor.mean(0)
      blendedScores = maxFrameScores.mul(0.85).add(meanFrameScores.mul(0.15))
      maxFrameScores.dispose()
      meanFrameScores.dispose()
    } else {
      blendedScores = scoresTensor.clone()
    }
    const scores521 = await blendedScores.data()
    blendedScores.dispose()
    const audioSetProbs = mapAudioSetToEcoSentry(scores521)

    if (customHead && embeddingsTensor) {
      // Run classifier head per-frame so brief transients (gunshots) & intermittent sounds aren't diluted
      const emb2d = embeddingsTensor.rank === 2 ? embeddingsTensor : embeddingsTensor.reshape([1, 1024])
      const framePreds = customHead.predict(emb2d)
      let pooledPred
      if (framePreds.rank === 2 && framePreds.shape[0] > 1) {
        const maxPred = framePreds.max(0)
        const meanPred = framePreds.mean(0)
        pooledPred = maxPred.mul(0.85).add(meanPred.mul(0.15))
        maxPred.dispose()
        meanPred.dispose()
      } else {
        pooledPred = framePreds.reshape([framePreds.shape[framePreds.shape.length - 1]])
      }
      const probsArr = await pooledPred.data()
      if (emb2d !== embeddingsTensor) emb2d.dispose()
      framePreds.dispose()
      pooledPred.dispose()

      const classes = customMetadata?.classes || AUDIO_CLASSES
      const customProbs = {}
      let customSum = 0
      classes.forEach((cls, idx) => {
        const val = probsArr[idx] || 0
        customProbs[cls] = val
        customSum += val
      })
      const normCustom = customSum > 1e-6 ? customSum : 1

      // Primary fine-tuned EcoSentry head (0.90) + light AudioSet prior (0.10),
      // with transient gunshot safeguard when AudioSet detects strong gunfire (>= 0.70).
      classProbs = {}
      let finalSum = 0
      for (const cls of AUDIO_CLASSES) {
        const cProb = (customProbs[cls] || 0) / normCustom
        const aProb = audioSetProbs[cls] || 0
        let blendedVal = 0.90 * cProb + 0.10 * aProb
        if (cls === 'gunshot' && aProb >= 0.70) {
          blendedVal = Math.max(blendedVal, 0.50 * cProb + 0.50 * aProb)
        }
        classProbs[cls] = blendedVal
        finalSum += blendedVal
      }
      const normFinal = finalSum > 1e-6 ? finalSum : 1
      for (const cls of AUDIO_CLASSES) {
        classProbs[cls] = Number((classProbs[cls] / normFinal).toFixed(4))
      }
      modelVersion = `${customMetadata?.model_version || 'ecosentry-audio-v2'}+audioset`
    } else {
      classProbs = audioSetProbs
    }

    outputList.forEach((t) => t?.dispose?.())
  } finally {
    waveformTensor.dispose()
  }

  // Sort classes by probability descending
  const sorted = Object.entries(classProbs).sort((a, b) => b[1] - a[1])
  const [topClass, topConf] = sorted[0] || ['other', 0]
  const alternatives = {}
  for (let i = 1; i < sorted.length; i++) {
    const [cls, prob] = sorted[i]
    if (prob > 0.001) {
      alternatives[cls] = Number(prob.toFixed(2))
    }
  }

  const rejectedAsUnknown = topConf < threshold
  const finalClassification = rejectedAsUnknown ? 'unknown' : topClass
  const isThreat = !rejectedAsUnknown && THREAT_CLASSES.has(topClass)

  return {
    classification: finalClassification,
    raw_predicted_class: topClass,
    confidence: Number(topConf.toFixed(2)),
    alternatives,
    all_scores: classProbs,
    rejected_as_unknown: rejectedAsUnknown,
    is_threat: isThreat,
    threshold_used: threshold,
    model_version: modelVersion,
    timestamp: new Date().toISOString(),
    duration_sec: preprocessed.durationSec,
    sample_rate: preprocessed.sampleRate,
    waveformPreview: preprocessed.waveformPreview,
    spectrogramPreview: preprocessed.spectrogramPreview
  }
}

/**
 * Generates an interactive synthetic test WAV Blob (useful for quick demo/testing without external files).
 */
export function synthesizeDemoAudioBlob(kind = 'chainsaw') {
  const sr = TARGET_SAMPLE_RATE
  const duration = 2.0
  const numSamples = sr * duration
  const samples = new Float32Array(numSamples)

  for (let i = 0; i < numSamples; i++) {
    const t = i / sr
    if (kind === 'gunshot') {
      // Sharp impulse at t=0.4s with exponential decay + broadband crack
      const dt = t - 0.4
      if (dt >= 0) {
        const env = Math.exp(-dt * 18)
        samples[i] = env * ((Math.random() * 2 - 1) * 0.85 + Math.sin(2 * Math.PI * 140 * dt) * 0.4)
      } else {
        samples[i] = (Math.random() * 2 - 1) * 0.01
      }
    } else if (kind === 'chainsaw') {
      // Sawtooth-like 85 Hz + harmonics modulated at 8 Hz
      const mod = 0.75 + 0.25 * Math.sin(2 * Math.PI * 8 * t)
      const saw =
        Math.sin(2 * Math.PI * 95 * t) * 0.5 +
        Math.sin(2 * Math.PI * 190 * t) * 0.3 +
        Math.sin(2 * Math.PI * 380 * t) * 0.2 +
        (Math.random() * 2 - 1) * 0.15
      samples[i] = saw * mod * 0.8
    } else if (kind === 'vehicle') {
      // Low engine rumble 55 Hz + 110 Hz
      samples[i] =
        (Math.sin(2 * Math.PI * 55 * t) * 0.6 +
          Math.sin(2 * Math.PI * 110 * t) * 0.3 +
          (Math.random() * 2 - 1) * 0.1) *
        0.75
    } else {
      // Forest ambience: gentle wind + bird-like chirps
      const bird =
        Math.sin(2 * Math.PI * (2400 + 600 * Math.sin(2 * Math.PI * 6 * t)) * t) *
        Math.max(0, Math.sin(2 * Math.PI * 1.5 * t)) *
        0.25
      samples[i] = (Math.random() * 2 - 1) * 0.08 + bird
    }
  }

  return encodeWavBlob(samples, sr)
}

function encodeWavBlob(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, samples.length * 2, true)

  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    offset += 2
  }

  return new Blob([buffer], { type: 'audio/wav' })
}
