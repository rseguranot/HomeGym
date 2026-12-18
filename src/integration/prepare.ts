import type { Snapshot } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import { saveAnswers, validateTime } from '../domain/questionnaire'
import { access, start, validDate } from '../progress/core'
import { planSession, type SessionPlan, type Today, type TrainingProfile } from '../training'

function trainingProfile(snapshot: Snapshot): TrainingProfile {
  // La validación pura de E1 también comprueba las exclusiones y la meta por edad.
  const { gender, goal, equipment, location, limitations, level, homeObjects } = saveAnswers({}, snapshot.answers, snapshot.step)
  if (!gender || !goal || !equipment || !location || !limitations) {
    throw new Error('Faltan respuestas del perfil para preparar el entrenamiento.')
  }
  return { gender, goal, equipment, location, limitations, level, homeObjects }
}

/** La fecha civil la aporta el controlador. Los ajustes se aplican a esta sesión únicamente. */
export function prepareWorkout(snapshot: Snapshot, profileId: string, date: string, today?: Today): SessionPlan {
  const { active, profile } = snapshot
  if (!profileId.trim() || profile.id !== profileId) throw new Error('El perfil no coincide con la sesión.')
  if (!active) throw new Error('Primero debes aceptar el plan semanal.')
  if (active.profileId !== profileId) throw new Error('El plan activo pertenece a otro perfil.')
  if (!validDate(date) || start(date, 'week') !== active.monday) {
    throw new Error('La fecha no corresponde a la semana activa.')
  }
  const days = active.days.filter(day => day.date === date)
  if (days.length !== 1) throw new Error('La fecha falta o está repetida en el plan activo.')
  const workout = days[0]!.workout
  if (!workout) throw new Error('Es un día de descanso. No hay entrenamiento programado.')
  if (active.days.some(day => day.date !== date && day.workout?.id === workout.id)) {
    throw new Error('El identificador de la sesión está repetido en el plan activo.')
  }
  validateTime(workout.time)
  return planSession(workout, trainingProfile(snapshot), today)
}

/** Usar la vista autenticada de E2. El identificador se obtiene de la membresía vigente. */
export function prepareAccountWorkout(view: AccountView, date: string, today?: Today): SessionPlan {
  const { family, self } = access(view, date)
  const { snapshot } = view
  const member = family.members.find(item => item.id === self.profileId)
  if (!snapshot || snapshot.profile.email !== view.email || !member || member.role !== view.role ||
      !family.households.some(home => home.id === member.householdId) ||
      (view.age !== undefined && view.age !== snapshot.answers.age)) {
    throw new Error('El perfil no coincide con la membresía familiar activa.')
  }
  return prepareWorkout(snapshot, self.profileId, date, today)
}
