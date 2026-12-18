import { isDeepStrictEqual } from 'node:util'
import type { AccountView } from '../../src/contracts/accounts'
import type { WorkoutReport, StoredWorkout } from '../../src/contracts/workout'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { withBreaks } from '../../src/domain/breaks'
import { repMs } from '../../src/training/plan'
import type { Tx } from '../port'
import { Denied } from '../port'
import { archivedWeek } from './archive'

type Entry = { key: string; record: StoredWorkout }
const storageKey = (id: string) => 'workouts:' + id
const invalid = () => new Denied('La sesión no coincide con el entrenamiento aceptado.', 400)

export function eraseWorkouts(tx: Tx, id: string) {
  tx.remove(storageKey(id))
}
export async function readWorkouts(tx: Tx, id: string) {
  const entries = (await tx.get<Entry[]>(storageKey(id))) ?? []
  return entries.map((item) => item.record)
}

export function weeklyResults(active: import('../../src/contracts').Plan | undefined, owner: string, existing: readonly StoredWorkout[]) {
  return existing.flatMap(row => {
    if (!active || active.profileId !== owner || row.profileId !== owner ||
        !active.days.some(day => day.date === row.scheduledDate && day.workout?.id === row.workoutId)) return []
    const { profileId, workoutId, revision, endedAtMs, scheduledDate, complete, feedback } = row
    return [{ profileId, workoutId, revision, endedAtMs, scheduledDate, complete,
      activeMs: row.activeMs, recordedReps: row.recordedReps,
      feedback: { difficulty: feedback.difficulty, shortOnTime: feedback.shortOnTime } }]
  })
}

function validate(view: AccountView, report: WorkoutReport): StoredWorkout {
  const snapshot = view.snapshot
  if (!snapshot?.active || report.profileId !== snapshot.profile.id) throw invalid()
  // Un cierre sin conexión puede llegar después de programar un descanso.
  // Solo la validación reconstruye la semana aceptada. El calendario no se modifica.
  const active = withBreaks(snapshot.active)
  const day = active.days.find((day) => day.workout?.id === report.workoutId)
  if (!day) throw invalid()
  const accepted = { ...view, snapshot: { ...snapshot, active } }
  let plan
  try {
    plan = prepareAccountWorkout(accepted, day.date, {
      minutes: report.minutes,
      location: report.location,
      equipment: report.equipment,
      focus: report.focus,
    })
  } catch {
    throw invalid()
  }
  const { blockIndex, activeMs, startedAtMs, endedAtMs, sets } = report
  const first = plan.blocks[0]
  // El calentamiento no admite reinicios, extensiones de descanso ni cambios de ritmo.
  if (blockIndex === 0 && first.kind === 'warmup' && activeMs >= first.durationMs) throw invalid()
  if (
    blockIndex > plan.blocks.length ||
    endedAtMs - startedAtMs < activeMs ||
    !Number.isFinite(new Date(endedAtMs).getTime()) ||
    new Set(report.equipment).size !== report.equipment.length ||
    !isDeepStrictEqual(plan.equipment, report.equipment)
  )
    throw invalid()
  let recordedReps = 0,
    coachedReps = 0,
    used = 0,
    minTime = 0
  for (const [i, block] of plan.blocks.entries()) {
    if (i > blockIndex) break
    if (i < blockIndex) minTime += block.durationMs
    if (block.kind !== 'work') continue
    const set = sets[used++]
    if (
      !set ||
      (i < blockIndex && set.coached !== block.target) ||
      (i === blockIndex && (set.corrected !== null || set.coached >= block.target))
    )
      throw invalid()
    if (i === blockIndex) minTime += set.coached * repMs
    recordedReps += set.corrected ?? set.coached
    coachedReps += set.coached
  }
  if (used !== sets.length || minTime > activeMs) throw invalid()
  return {
    ...report,
    scheduledDate: day.date,
    complete: blockIndex === plan.blocks.length,
    recordedReps,
    coachedReps,
  }
}

async function acceptedWeek(tx: Tx, view: AccountView, report: WorkoutReport): Promise<AccountView> {
  const current = view.snapshot
  if (
    view.status !== 'active' || !current?.active ||
    current.profile.id !== report.profileId || current.active.profileId !== current.profile.id ||
    current.profile.email !== view.email
  ) throw invalid()

  // Una rutina activa, incluso si ahora está en descanso, nunca se revalida contra el archivo.
  if (current.active.days.some(day =>
    day.workout?.id === report.workoutId || day.pausedWorkout?.id === report.workoutId
  )) return view

  const saved = await archivedWeek(tx, current.profile.id, report.workoutId)
  if (
    !saved?.active || saved.profile.id !== current.profile.id || saved.active.profileId !== current.profile.id ||
    saved.active.monday >= current.active.monday || current.answers.age === undefined ||
    saved.answers.age !== current.answers.age
  ) throw invalid()

  // La semana conserva sus respuestas y ejercicios. El titular y la membresía son los vigentes.
  return { ...view, snapshot: { ...saved, profile: current.profile } }
}

/** Cada rutina admite un cierre definitivo por titular, aunque llegue después de cambiar de semana. */
export async function recordWorkout(
  tx: Tx,
  view: AccountView,
  idempotencyKey: string,
  report: WorkoutReport,
) {
  const record = validate(await acceptedWeek(tx, view, report), report)
  const pk = storageKey(record.profileId)
  const entries = (await tx.get<Entry[]>(pk)) ?? []
  const previous = entries.find(item => item.record.workoutId === record.workoutId)
  if (previous) {
    if (previous.key !== idempotencyKey || !isDeepStrictEqual(previous.record, record)) {
      throw new Denied('La sesión ya tiene otro cierre guardado. Revisa el historial.', 409, 'workout-closure-conflict')
    }
  } else {
    if (entries.some(item => item.key === idempotencyKey))
      throw new Denied('La clave del cierre ya corresponde a otra rutina. Revisa el historial.', 409)
    tx.put(pk, [...entries, { key: idempotencyKey, record }])
  }
  return { workoutId: record.workoutId, revision: record.revision, idempotencyKey }
}
