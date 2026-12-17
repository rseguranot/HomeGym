import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb'
import { breakConflict, workoutsToPause } from '../domain/breaks'
import { advanceWeek } from '../domain/next-week'
import { recover, type Recovery } from '../domain/recovery'
import { trainingStore } from '../training/storage'
import { shorterDuration } from '../contracts'
import type { Planner, Profile, Snapshot, Action, Plan, Answers } from '../contracts'
import { alternatives, transition } from '../domain/actions'
import { PlannerError } from '../domain/questionnaire'

const profiles: Profile[] = import.meta.env.MODE === 'pilot' ? [] : [
  { id: 'ana', name: 'Ana', email: 'ana@example.test' },
  { id: 'juan', name: 'Juan', email: 'juan@example.test' },
]

interface DemoDB extends DBSchema {
  profiles: { key: string, value: Snapshot }
  session: { key: string, value: string }
}

type Mode = 'readonly' | 'readwrite'
type Transaction<M extends Mode> = IDBPTransaction<DemoDB, ['profiles', 'session'], M>

async function transact<M extends Mode, T>(mode: M, run: (tx: Transaction<M>) => Promise<T>): Promise<T> {
  let db: IDBPDatabase<DemoDB> | undefined
  try {
    db = await openDB<DemoDB>('homegym-demo', 1, {
      upgrade(database) {
        database.createObjectStore('profiles')
        database.createObjectStore('session')
      },
    })
    const tx = db.transaction(['profiles', 'session'], mode)
    try {
      const result = await run(tx)
      await tx.done
      return result
    } catch (error) {
      try { tx.abort() } catch { /* La transacción ya terminó. */ }
      await tx.done.catch(() => undefined)
      throw error
    }
  } catch (error) {
    if (error instanceof PlannerError) throw error
    throw new PlannerError('No se pudo acceder a los datos locales. Revisa el almacenamiento del dispositivo y vuelve a intentarlo.', { cause: error })
  } finally {
    db?.close()
  }
}

export type WeekChange = { type: 'advanceWeek'; monday: string; answers: Answers; weekMinutes?: number; weekGentle?: true }
export type DemoSnapshot = Snapshot & { history?: Plan[] }

async function moveUnstarted(snapshot: Snapshot, action: Recovery) {
  const { id } = snapshot.profile
  return withUnstarted(snapshot, action, () => transact('readwrite', async tx => {
    const store = tx.objectStore('profiles')
    const state = await store.get(id)
    if (!state || state.profile.id !== id || await tx.objectStore('session').get('current') !== id)
      throw new PlannerError('La sesión cambió. Vuelve a ingresar.')
    const next = recover(state, snapshot.revision, action, new Date())
    if (next !== state) await store.put(next, id)
    return next
  }))
}

export async function withUnstarted<T>(snapshot: Snapshot, action: Recovery, commit: () => Promise<T>) {
  return withCalendarLock(async () => {
    if (await trainingStore.read(snapshot.profile.id, action.workoutId) !== null) {
      throw new PlannerError('Esta sesión ya tiene actividad. Conservamos su fecha.')
    }
    return commit()
  })
}

export function withBreakCheck<T>(snapshot: Snapshot, action: Action, commit: () => Promise<T>, demo = false) {
  if (action.type !== 'trainingBreak' || !action.paused) return commit()
  return withCalendarLock(async () => {
    const current = demo ? await planner.restore() : snapshot
    if (!current || current.profile.id !== snapshot.profile.id || current.revision !== snapshot.revision)
      throw new PlannerError('El calendario cambió. Recarga tu semana.')
    for (const { date, id } of workoutsToPause(current, action)) {
      if (await trainingStore.read(current.profile.id, id) !== null)
        throw new PlannerError(breakConflict(date))
    }
    return commit()
  })
}

async function withCalendarLock<T>(move: () => Promise<T>) {
  // Compartir el bloqueo del reproductor sin esperar a que termine una sesión.
  const locks = globalThis.navigator?.locks
  if (!locks) return move()
  return locks.request('homegym-workout', { ifAvailable: true }, lock => {
    if (!lock) throw new PlannerError('Hay un entrenamiento abierto. Ciérralo antes de cambiar la fecha.')
    return move()
  })
}

function answersForWeek({ answers, weekMinutes, weekGentle }: WeekChange): Answers {
  if (weekGentle !== undefined && (weekGentle !== true || weekMinutes !== undefined)) {
    throw new PlannerError('Elige solo un ajuste para esta semana.')
  }
  if (weekMinutes === undefined) return answers
  if (weekMinutes !== shorterDuration(answers.minutes)) {
    throw new PlannerError('Solo puedes reducir la duración habitual un nivel esta semana. El mínimo es de 10 minutos.')
  }
  return { ...answers, minutes: weekMinutes }
}

export const planner: Omit<Planner, 'apply'> & {
  apply(snapshot: Snapshot, action: Action | WeekChange | Recovery): Promise<Snapshot>
} = {
  profiles: profiles.map(profile => ({ ...profile })),

  async open(profileId, email) {
    const profile = profiles.find(item => item.id === profileId)
    if (!profile || profile.email !== email.trim().toLowerCase()) {
      throw new PlannerError('El correo no coincide con la invitación. Elige la cuenta de ejemplo correcta.')
    }
    return transact('readwrite', async tx => {
      const store = tx.objectStore('profiles')
      let state = await store.get(profileId)
      if (!state) {
        state = { profile: { ...profile }, answers: {}, step: 0, revision: 0 }
        await store.put(state, profileId)
      }
      await tx.objectStore('session').put(profileId, 'current')
      return state
    })
  },

  restore() {
    return transact('readonly', async tx => {
      const profileId = await tx.objectStore('session').get('current')
      if (!profileId) return null
      return (await tx.objectStore('profiles').get(profileId)) ?? null
    })
  },

  logout() {
    return transact('readwrite', tx => tx.objectStore('session').delete('current'))
  },

  apply(snapshot, action) {
    if (action.type === 'recoverWorkout') return moveUnstarted(snapshot, action)
    const { profile: { id }, revision } = snapshot
    const commit = () => transact('readwrite', async tx => {
      const current = await tx.objectStore('session').get('current')
      if (current !== id) throw new PlannerError('La sesión cambió. Vuelve a abrir el perfil de ejemplo.')
      const store = tx.objectStore('profiles')
      const state = await store.get(id)
      if (!state) throw new PlannerError('No se encontró el perfil de ejemplo. Vuelve a ingresar.')
      if (action.type === 'advanceWeek') {
        const answers = answersForWeek(action)
        if (action.monday === state.active?.monday) return advanceWeek(state, revision, action.monday)
        const next = advanceWeek({ ...state, answers }, revision, action.monday, action.weekGentle)
        const archived: DemoSnapshot = {
          ...next,
          answers: action.answers,
          history: [...((state as DemoSnapshot).history ?? []), state.active!],
        }
        await store.put(archived, id)
        return archived
      }
      const next = transition(state, revision, action)
      if (next !== state) await store.put(next, id)
      return next
    })
    return action.type === 'advanceWeek' ? commit() : withBreakCheck(snapshot, action, commit, true)
  },

  alternatives,
}
