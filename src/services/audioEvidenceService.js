/**
 * EcoSentry Module A - Audio Evidence Persistence Service (A5)
 *
 * Stores recorded/uploaded audio clips in browser IndexedDB (works offline & in Guest mode)
 * and optionally uploads to Supabase Storage (`audio-evidence` bucket) when configured.
 */

import { supabase, isSupabaseConfigured } from '../supabaseClient'

const DB_NAME = 'ecosentry_audio_evidence_db'
const STORE_NAME = 'audio_clips'
const DB_VERSION = 1

function openEvidenceDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Persists an audio evidence blob and prediction metadata under `evidenceId`.
 * Returns `{ evidenceId, storageType, publicUrl? }`.
 */
export async function saveAudioEvidence(evidenceId, audioBlob, metadata = {}) {
  let storageType = 'indexeddb'
  let publicUrl = null

  try {
    const db = await openEvidenceDb()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put({
        id: evidenceId,
        blob: audioBlob,
        mimeType: audioBlob.type || 'audio/wav',
        sizeBytes: audioBlob.size || 0,
        savedAt: new Date().toISOString(),
        ...metadata
      })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch (err) {
    console.warn('[EcoSentry AudioEvidence] IndexedDB save skipped:', err)
  }

  if (isSupabaseConfigured) {
    try {
      const ext = audioBlob.type?.includes('webm') ? 'webm' : 'wav'
      const path = `incidents/${evidenceId}.${ext}`
      const { error } = await supabase.storage
        .from('audio-evidence')
        .upload(path, audioBlob, { upsert: true, contentType: audioBlob.type || 'audio/wav' })

      if (!error) {
        const { data } = supabase.storage.from('audio-evidence').getPublicUrl(path)
        publicUrl = data?.publicUrl || null
        storageType = 'indexeddb+supabase'
      }
    } catch {
      // Bucket may not exist yet; IndexedDB remains authoritative local fallback
    }
  }

  return { evidenceId, storageType, publicUrl }
}

/**
 * Retrieves an audio evidence Blob from IndexedDB for playback in MarkerDetailModal.
 */
export async function getAudioEvidence(evidenceId) {
  if (!evidenceId) return null
  try {
    const db = await openEvidenceDb()
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(evidenceId)
      req.onsuccess = () => resolve(req.result || null)
      req.onerror = () => reject(req.error)
    })
    return record
  } catch {
    return null
  }
}
