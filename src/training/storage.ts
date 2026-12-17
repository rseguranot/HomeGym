import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb'
import type { SessionEvent } from './commands'
import type { SessionPlan } from './plan'
import { restoreSession, startSession, stepSession, type Session } from './session'

export interface Volumes {
  readonly voice: number
  readonly music: number
}

export interface PendingSession {
  readonly idempotencyKey: string
  readonly session: Session
}

export type SendSession = (item: PendingSession, signal: AbortSignal) => Promise<void>

type Key = [string, string]
interface TrainingDB extends DBSchema {
  sessions: {
    key: Key
    value: { session: Session; pending?: { profileId: string; id: string } }
    indexes: { pendingProfile: string }
  }
  volumes: { key: Key; value: Volumes }
}
type Mode = 'readonly' | 'readwrite'
type Transaction<M extends Mode> = IDBPTransaction<TrainingDB, ['sessions', 'volumes'], M>

export class TrainingStorageError extends Error {}

function key(profileId: string, id: string): Key {
  if (!profileId.trim() || !id.trim()) throw new TrainingStorageError('Falta el perfil, la rutina o el equipo.')
  return [profileId, id]
}

// No se abre IndexedDB al importar. Ninguna operación de transporte espera dentro de la transacción.
async function transact<M extends Mode, T>(mode: M, run: (tx: Transaction<M>) => Promise<T>): Promise<T> {
  let db: IDBPDatabase<TrainingDB> | undefined
  try {
    db = await openDB<TrainingDB>('homegym-training', 1, {
      upgrade(database) {
        const sessions = database.createObjectStore('sessions')
        sessions.createIndex('pendingProfile', 'pending.profileId')
        database.createObjectStore('volumes')
      },
    })
    const tx = db.transaction(['sessions', 'volumes'], mode)
    try {
      const result = await run(tx)
      await tx.done
      return result
    } catch (error) {
      try { tx.abort() } catch { /* Ya finalizó. */ }
      await tx.done.catch(() => undefined)
      throw error
    }
  } catch (cause) {
    if (cause instanceof TrainingStorageError) throw cause
    throw new TrainingStorageError('No se pudo acceder al almacenamiento local de entrenamiento.', { cause })
  } finally {
    db?.close()
  }
}

// La cola es un índice de las sesiones pendientes. Una sola escritura reemplaza
// el estado completo y su identificador, incluso después de varios días sin red.
async function save(tx: Transaction<'readwrite'>, session: Session) {
  const { profileId, plan } = session
  const id = crypto.getRandomValues(new Uint32Array(4)).join('-')
  await tx.objectStore('sessions').put({ session, pending: { profileId, id } }, key(profileId, plan.workoutId))
}

async function syncPending(profileId: string, send: SendSession, signal: AbortSignal) {
  const keys = await transact('readonly', tx =>
    tx.objectStore('sessions').index('pendingProfile').getAllKeys(profileId))
  let sent = 0
  let failed = 0
  for (const sessionKey of keys) {
    const row = await transact('readonly', tx => tx.objectStore('sessions').get(sessionKey))
    if (signal.aborted) break
    if (!row?.pending || row.session.profileId !== profileId) continue
    const idempotencyKey = row.pending.id
    try {
      await send({ idempotencyKey, session: row.session }, signal)
    } catch {
      failed++
      continue
    }
    sent++
    await transact('readwrite', async tx => {
      const store = tx.objectStore('sessions')
      const current = await store.get(sessionKey)
      // Una respuesta tardía no puede quitar una revisión posterior ni revivir datos borrados.
      if (current?.pending?.id === idempotencyKey) await store.put({ session: current.session }, sessionKey)
    })
  }
  return { sent, failed }
}

const syncing = new Map<string, { controller: AbortController; task: ReturnType<typeof syncPending> }>()

async function reopen(tx: Transaction<'readwrite'>, saved: Session, atMs: number) {
  const session = restoreSession(saved, atMs)
  if (session !== saved) await save(tx, session)
  return session
}

export const trainingStore = {
  /** Un Workout de E1 corresponde a una sesión por perfil. Un segundo inicio no la reinicia. */
  start(profileId: string, plan: SessionPlan, atMs: number) {
    const initial = startSession(profileId, plan, atMs)
    return transact('readwrite', async tx => {
      const row = await tx.objectStore('sessions').get(key(profileId, plan.workoutId))
      if (row) {
        // Un inicio repetido es idempotente. Volver más tarde requiere continuar expresamente.
        return row.session.startedAtMs === atMs ? row.session : reopen(tx, row.session, atMs)
      }
      await save(tx, initial)
      return initial
    })
  },

  /** Usar al reabrir la app. Conserva la posición, incluso tras un cierre sin aviso. */
  restore(profileId: string, workoutId: string, atMs: number) {
    return transact('readwrite', async tx => {
      const row = await tx.objectStore('sessions').get(key(profileId, workoutId))
      return row ? reopen(tx, row.session, atMs) : null
    })
  },

  /** Leer, avanzar y confirmar en la misma transacción. Emitir counts solo después de esperar step. */
  step(profileId: string, workoutId: string, event: SessionEvent) {
    return transact('readwrite', async tx => {
      const row = await tx.objectStore('sessions').get(key(profileId, workoutId))
      if (!row) throw new TrainingStorageError('No hay una sesión guardada para este perfil y rutina.')
      const result = stepSession(row.session, event)
      if (result.session !== row.session) await save(tx, result.session)
      return result
    })
  },

  /** El adaptador inyectado confirma al resolver y rechaza si hay que reintentar.
   * Debe atender la cancelación, deduplicar por idempotencyKey y respetar la revisión por perfil y rutina. */
  sync(profileId: string, send: SendSession) {
    const current = syncing.get(profileId)
    if (current) return current.task
    const controller = new AbortController()
    const task = syncPending(profileId, send, controller.signal).finally(() => {
      if (syncing.get(profileId)?.controller === controller) syncing.delete(profileId)
    })
    syncing.set(profileId, { controller, task })
    return task
  },

  loadVolumes(profileId: string, deviceId: string): Promise<Volumes> {
    return transact('readonly', async tx =>
      (await tx.objectStore('volumes').get(key(profileId, deviceId))) ?? { voice: 1, music: 0.5 })
  },

  saveVolumes(profileId: string, deviceId: string, { voice, music }: Volumes) {
    return transact('readwrite', async tx => {
      if (![voice, music].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
        throw new TrainingStorageError('Los volúmenes deben estar entre 0 y 1.')
      }
      await tx.objectStore('volumes').put({ voice, music }, key(profileId, deviceId))
    })
  },

  async deleteProfile(profileId: string) {
    await transact('readwrite', async tx => {
      if (!profileId.trim()) throw new TrainingStorageError('Falta el perfil.')
      // En las claves compuestas cualquier cadena de la segunda posición precede a un arreglo.
      const range = IDBKeyRange.bound([profileId], [profileId, []], false, true)
      await tx.objectStore('sessions').delete(range)
      await tx.objectStore('volumes').delete(range)
    })
    syncing.get(profileId)?.controller.abort()
    syncing.delete(profileId)
  },
}
