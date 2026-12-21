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

export type SendSession = (item: PendingSession, signal: AbortSignal) => Promise<void | 'conflict'>

type Key = [string, string]
interface TrainingDB extends DBSchema {
  sessions: {
    key: Key
    value: { session: Session; pending?: { profileId: string; id: string; conflict?: true } }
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

function profileRange(profileId: string) {
  if (!profileId.trim()) throw new TrainingStorageError('Falta el perfil.')
  // En las claves compuestas cualquier cadena de la segunda posición precede a un arreglo.
  return IDBKeyRange.bound([profileId], [profileId, []], false, true)
}

// No se abre IndexedDB al importar. Ninguna operación de transporte espera dentro de la transacción.
async function transact<M extends Mode, T>(
  mode: M, run: (tx: Transaction<M>) => Promise<T>, signal?: AbortSignal,
): Promise<T> {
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
    const abort = () => {
      try { tx.abort() } catch { /* Ya finalizó. */ }
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      const result = await run(tx)
      await tx.done
      return result
    } catch (error) {
      abort()
      await tx.done.catch(() => undefined)
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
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

type SyncScope = 'all' | 'finished'

async function syncPending(profileId: string, scope: SyncScope, send: SendSession, signal: AbortSignal) {
  if (signal.aborted) return { sent: 0, failed: 0 }
  const keys = await transact('readonly', tx =>
    tx.objectStore('sessions').index('pendingProfile').getAllKeys(profileId))
  let sent = 0
  let failed = 0
  for (const sessionKey of keys) {
    if (signal.aborted) break
    const row = await transact('readonly', tx => tx.objectStore('sessions').get(sessionKey))
    if (signal.aborted) break
    if (row?.pending?.profileId !== profileId || row.session.profileId !== profileId) continue
    if (row.pending.conflict === true) continue
    if (scope === 'finished' && row.session.mode.type !== 'finished') continue
    const idempotencyKey = row.pending.id
    let outcome: Awaited<ReturnType<SendSession>>
    try {
      outcome = await send({ idempotencyKey, session: row.session }, signal)
    } catch {
      if (signal.aborted) break
      failed++
      continue
    }
    if (signal.aborted) break
    // Aplicar el recibo o el conflicto solo a la revisión enviada, incluso tras cerrar el perfil.
    try {
      await transact('readwrite', async tx => {
        if (signal.aborted) return
        const store = tx.objectStore('sessions')
        const current = await store.get(sessionKey)
        if (!signal.aborted && current?.pending?.id === idempotencyKey) {
          if (outcome === 'conflict') {
            await store.put({ ...current, pending: { ...current.pending, conflict: true } }, sessionKey)
          } else {
            await store.put({ session: current.session }, sessionKey)
          }
        }
      }, signal)
    } catch (error) {
      if (signal.aborted) break
      throw error
    }
    if (signal.aborted) break
    if (outcome !== 'conflict') sent++
  }
  return { sent, failed }
}

type SyncTask = ReturnType<typeof syncPending>
const syncing = new Map<string, { scope: SyncScope; controller: AbortController; task: SyncTask }>()

// Solo solicitudes con el mismo filtro comparten resultados. Cada cambio de filtro
// espera al envío anterior y vuelve a consultar la cola con su propio transporte.
function enqueueSync(profileId: string, scope: SyncScope, send: SendSession): SyncTask {
  const current = syncing.get(profileId)
  if (current?.scope === scope) return current.task
  const controller = current?.controller ?? new AbortController()
  const run = () => syncPending(profileId, scope, send, controller.signal)
  const task: SyncTask = (current ? current.task.then(run, run) : run()).finally(() => {
    if (syncing.get(profileId)?.task === task) syncing.delete(profileId)
  })
  syncing.set(profileId, { scope, controller, task })
  return task
}

function cancelSync(profileId: string): void {
  const current = syncing.get(profileId)
  syncing.delete(profileId)
  current?.controller.abort()
}

function pendingWorkoutState(profileId: string) {
  return transact('readonly', async tx => {
    const state = { pending: false, conflict: false }
    let cursor = await tx.objectStore('sessions').index('pendingProfile').openCursor(profileId)
    while (cursor) {
      const { session, pending } = cursor.value
      if (session.profileId === profileId && session.mode.type === 'finished' && pending?.profileId === profileId) {
        if (pending.conflict === true) state.conflict = true
        else state.pending = true
        if (state.pending && state.conflict) break
      }
      cursor = await cursor.continue()
    }
    return state
  })
}

async function reopen(tx: Transaction<'readwrite'>, saved: Session, atMs: number) {
  const session = restoreSession(saved, atMs)
  if (session !== saved) await save(tx, session)
  return session
}

export const trainingStore = {
  /** Consultar el progreso desde el calendario sin pausar la sesión de otra pestaña. */
  read(profileId: string, workoutId: string) {
    return transact('readonly', async tx =>
      (await tx.objectStore('sessions').get(key(profileId, workoutId)))?.session ?? null)
  },

  /** Historial local del perfil, incluidos los cierres que todavía esperan sincronización. */
  finished(profileId: string): Promise<Session[]> {
    return transact('readonly', async tx => {
      const sessions: Session[] = []
      let cursor = await tx.objectStore('sessions').openCursor(profileRange(profileId))
      while (cursor) {
        const [owner, workoutId] = cursor.key
        const session = cursor.value?.session
        if (cursor.key.length === 2 && owner === profileId && typeof workoutId === 'string' && workoutId.trim() &&
            session?.mode?.type === 'finished' && session.profileId === owner && session.plan?.workoutId === workoutId) {
          sessions.push(session)
        }
        cursor = await cursor.continue()
      }
      return sessions
    })
  },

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
    return enqueueSync(profileId, 'all', send)
  },

  /** Envía solo cierres con retroalimentación. Las demás sesiones siguen pendientes. */
  syncFinished(profileId: string, send: SendSession) {
    return enqueueSync(profileId, 'finished', send)
  },

  pendingWorkoutState,

  async hasWorkoutConflict(profileId: string) {
    return (await pendingWorkoutState(profileId)).conflict
  },

  conflictedWorkouts(profileId: string): Promise<Session[]> {
    return transact('readonly', async tx => {
      const rows = await tx.objectStore('sessions').index('pendingProfile').getAll(profileId)
      return rows.filter(({ pending, session }) => pending?.conflict === true &&
        session.profileId === profileId && session.mode.type === 'finished').map(row => row.session)
    })
  },

  /** Cancela los dos tipos de envío del perfil sin borrar la cola local. */
  cancelSync,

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
      const range = profileRange(profileId)
      await tx.objectStore('sessions').delete(range)
      await tx.objectStore('volumes').delete(range)
    })
    cancelSync(profileId)
  },
}
