import type { Answers, Plan, Snapshot } from '../contracts'
import { shift, start, validDate } from '../progress/core'
import { withBreaks } from './breaks'
import { generatePlan } from './plan'
import { PlannerError } from './questionnaire'

function currentPlan({ active, profile, revision }: Snapshot): Plan {
  if (!active) throw new PlannerError('Primero acepta tu plan semanal.')
  if (!profile.id.trim() || active.profileId !== profile.id) {
    throw new PlannerError('El plan activo no corresponde a tu perfil.')
  }
  if (!validDate(active.monday) || start(active.monday, 'week') !== active.monday) {
    throw new PlannerError('Revisa el lunes de la semana activa.')
  }
  if (!Number.isSafeInteger(revision) || revision < 0 || !Number.isSafeInteger(active.revision) ||
      active.revision < 0 || active.revision > revision) {
    throw new PlannerError('La revisión del plan activo no es válida.')
  }
  return active
}

function prepare(snapshot: Snapshot, monday: string, gentle?: true): Plan {
  const revision = snapshot.revision + 1
  if (!Number.isSafeInteger(revision) || !validDate(monday) || !validDate(shift(monday, 6))) {
    throw new PlannerError('No se pudo preparar la semana siguiente.')
  }
  // generatePlan valida las respuestas completas y trabaja con el calendario local.
  // Usar el mediodía local evita convertir el lunes en domingo al oeste de UTC.
  const date = new Date(monday + 'T12:00:00')
  const plan = generatePlan(snapshot.profile.id, snapshot.answers as Answers, revision, date)
  if (plan.days.some((day, index) => day.date !== shift(monday, index))) {
    throw new PlannerError('Las fechas del plan no coinciden con la semana solicitada.')
  }
  // Marcar antes de aplicar descansos para conservar el ritmo si se reactiva una fecha.
  if (gentle) {
    for (const day of plan.days) if (day.workout) day.workout.gentle = true
  }
  return withBreaks(plan, snapshot.trainingBreaks)
}

export function nextWeek(snapshot: Snapshot, gentle?: true): Plan {
  return prepare(snapshot, shift(currentPlan(snapshot).monday, 7), gentle)
}

export function advanceWeek(snapshot: Snapshot, expected: number, monday: string, gentle?: true): Snapshot {
  const active = currentPlan(snapshot)
  // Un descanso posterior cambia la revisión del estado, pero conserva la del plan.
  if (monday === active.monday && expected >= 0 &&
      (expected === snapshot.revision || expected === active.revision - 1)) {
    return snapshot
  }
  if (expected !== snapshot.revision) {
    throw new PlannerError('La información cambió en otra pestaña. Recarga para revisar la última versión.')
  }
  if (monday !== shift(active.monday, 7)) {
    throw new PlannerError('Solo puedes avanzar al lunes de la semana siguiente.')
  }
  const plan = prepare(snapshot, monday, gentle)
  return { ...snapshot, revision: plan.revision, active: plan }
}
