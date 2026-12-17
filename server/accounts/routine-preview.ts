import { discomfortReply } from '../../src/coach/journal-answer'
import { localIntent } from '../../src/coach/local-intent'
import { dateLabel, requestedDate } from '../../src/coach/plan-date'
import { routineRequest } from '../../src/coach/routine-request'
import type { CoachCommand, CoachResult } from '../../src/contracts/coach'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { execute } from '../accounts'
import { Denied, type Access, type Tx } from '../port'
import type { Account } from './model'
import { readWorkouts } from './workouts'

const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santo_Domingo', dateStyle: 'short' })

export async function routinePreview(
  tx: Tx,
  access: Access,
  account: Account,
  { text, date, revision }: Extract<CoachCommand, { type: 'previewRoutine' }>,
): Promise<Pick<CoachResult, 'reply' | 'routine'>> {
  const { active, profile } = account.snapshot
  if (!active || active.profileId !== profile.id || account.snapshot.revision !== revision) {
    throw new Denied('El calendario cambió. Recarga para ver la sesión actual.', 409)
  }
  if (localIntent(text) === 'pain') return { reply: discomfortReply }
  const options = routineRequest(text)
  if (!options) return { reply: 'Pídeme una zona y una duración, por ejemplo «Quiero piernas 20 minutos sin equipo».' }
  if (requestedDate(text, active, calendar.format(access.now), date) !== date) {
    return { reply: 'Selecciona el día de hoy en Inicio o pídeme la rutina sin decir «hoy» para usar el día seleccionado.' }
  }
  const day = active.days.find(item => item.date === date)
  if (!day) return { reply: 'Elige un día de la semana activa en Inicio.' }
  const { workout } = day
  if (!workout) return { reply: 'El ' + dateLabel(date) + ' es de descanso. Elige un día de entrenamiento en Inicio.' }
  if (options.minutes > workout.minutes) {
    return { reply: 'Tienes ' + workout.minutes + ' minutos en el plan. Pídeme una rutina de esa duración o menos.' }
  }
  const { id: workoutId } = workout
  if (account.startedWorkouts?.includes(workoutId) ||
      account.reservations?.some(item => item.workoutId === workoutId && item.expiresAt > access.now) ||
      (await readWorkouts(tx, profile.id)).some(item => item.workoutId === workoutId)) {
    return { reply: 'Esta rutina ya tiene actividad o está reservada. Puedes revisar su estado en Entrenamiento.' }
  }

  const { view } = await execute(tx, access, { type: 'view' })
  let preview
  try {
    preview = prepareAccountWorkout(view, date, options)
  } catch {
    return { reply: 'No pude preparar esa rutina con tus restricciones y el equipo disponible. Prueba otra zona.' }
  }
  const exercises = new Set(preview.blocks.flatMap(block =>
    block.kind === 'work' || block.kind === 'hold' ? [block.exercise] : []))
  const reply = preview.title + ' · ' + dateLabel(date) + ' · ' + preview.minutes + ' minutos' +
    (options.equipment ? ' sin equipo' : '') + '. ' + [...exercises].join(', ') +
    '. Solo cambia esta sesión si decides empezar.'
  return { reply, routine: { date, workoutId, revision, options } }
}
