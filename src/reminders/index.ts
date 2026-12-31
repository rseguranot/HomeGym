import { displayTime } from '../domain/display-time'
import type { ISODate, Meal, Plan, Snapshot } from '../contracts'
import { beforeWorkout, civilDate, compareTime, quietHours, sundayOf, validateTime, type LocalTime, type QuietHours } from './local'

export type { LocalTime } from './local'

export interface Reminder extends LocalTime {
  readonly key: string
  readonly profileId: Plan['profileId']
  readonly kind: 'workout' | 'weekly' | 'meal' | 'weight' | 'measures' | 'photo'
  readonly title: string
  readonly body: string
}

export interface ReminderInput {
  readonly snapshot: Pick<Snapshot, 'profile' | 'active'>
  readonly now: LocalTime
  readonly enabled: boolean
  /** Habilitar solo cuando esté listo el plan que comienza el lunes siguiente. */
  readonly nextWeekReady?: boolean
  readonly journal?: {
    profileId: string; age: number; weight?: boolean; measures?: boolean
    records: readonly { date: string; adult: boolean; weight?: unknown; measures?: object }[]
  }
  /** Incluir solo si el titular activó el aviso y su lista de fechas está verificada. */
  readonly photos?: { profileId: string; age: number; dates: readonly string[] }
  readonly sundayTime?: string
  /** Intervalo local diario. Omitir los avisos que caerían en él. */
  readonly quietHours?: QuietHours
  /** Cada franja se activa al indicar su hora. Omitirla para desactivar su aviso. */
  readonly mealTimes?: Readonly<Partial<Record<Meal['slot'], string>>>
  /** Admite directamente las entradas confirmadas de FoodDiary.entries. */
  readonly confirmedMeals?: readonly { profileId: string; date: ISODate; slot: Meal['slot'] }[]
  readonly deliveredKeys?: readonly string[]
}

function key(...parts: string[]) {
  return parts.map(encodeURIComponent).join(':')
}

function needsPhotoReminder(dates: readonly string[], sunday: ISODate, today: ISODate) {
  if (!Array.isArray(dates) || civilDate(sunday).getUTCDate() > 7) return false
  const month = sunday.slice(0, 7)
  try {
    for (const date of dates) {
      if (typeof date !== 'string') return false
      civilDate(date)
      if (date <= today && date.slice(0, 7) === month) return false
    }
  } catch {
    // Una fecha dañada deja el estado de las fotos sin verificar.
    return false
  }
  return true
}

/** Devuelve los avisos del perfil desde el minuto indicado, en orden local. */
export function planReminders(input: ReminderInput): Reminder[] {
  const { profile, active } = input.snapshot
  if (!input.enabled || !active) return []
  if (!profile.id.trim() || profile.id !== active.profileId) throw new Error('El plan no pertenece al perfil.')
  civilDate(input.now.date)
  validateTime(input.now.time)
  const sunday = sundayOf(active.monday)
  const quiet = quietHours(input.quietHours)
  const delivered = new Set(input.deliveredKeys)
  const confirmed = new Set(input.confirmedMeals?.filter(entry => entry.profileId === profile.id)
    .map(entry => key(entry.date, entry.slot)))
  const reminders = new Map<string, Reminder>()

  function add(kind: Reminder['kind'], source: string[], at: LocalTime, title: string, body: string) {
    const id = key(profile.id, kind, ...source)
    if (compareTime(at, input.now) < 0 || delivered.has(id)) return
    if (quiet && (quiet.start < quiet.end ? at.time >= quiet.start && at.time < quiet.end
      : at.time >= quiet.start || at.time < quiet.end)) return
    reminders.set(id, { key: id, profileId: profile.id, kind, ...at, title, body })
  }

  for (const { date, workout, meals } of active.days) {
    if (date < active.monday || date > sunday) throw new Error('El día no pertenece a la semana del plan.')
    civilDate(date)
    if (workout) {
      // Una sesión movida origina otro aviso, aunque conserve su identificador.
      add('workout', [workout.id, date, workout.time], beforeWorkout(date, workout.time),
        'Entrenas en 15 minutos', `${workout.title} a las ${displayTime(workout.time)}.`)
    }
    for (const meal of meals) {
      const time = input.mealTimes?.[meal.slot]
      if (time === undefined || confirmed.has(key(date, meal.slot))) continue
      validateTime(time)
      add('meal', [date, meal.slot], { date, time }, meal.slot, meal.title)
    }
  }
  const journal = input.journal
  if (journal?.profileId === profile.id && Number.isInteger(journal.age) && journal.age >= 18 && journal.age <= 110) {
    const recorded = journal.records.filter(r => r.adult && r.date <= input.now.date && r.date <= sunday)
    if (journal.weight && !recorded.some(r => r.date >= active.monday && r.weight)) {
      add('weight', [sunday], { date: sunday, time: '09:00' }, 'Registro semanal', 'Si quieres, registra tu peso en Progreso.')
    }
    if (journal.measures && civilDate(sunday).getUTCDate() <= 7 &&
        !recorded.some(r => r.date.slice(0, 7) === sunday.slice(0, 7) && Object.keys(r.measures ?? {}).length)) {
      add('measures', [sunday], { date: sunday, time: '09:15' }, 'Registro mensual', 'Puedes actualizar tus medidas en Progreso.')
    }
  }
  const photos = input.photos
  if (photos?.profileId === profile.id && Number.isInteger(photos.age) && photos.age >= 18 && photos.age <= 110 &&
      needsPhotoReminder(photos.dates, sunday, input.now.date)) {
    add('photo', [sunday], { date: sunday, time: '09:30' }, 'Registro mensual', 'Si quieres, agrega una foto en Progreso.')
  }
  if (input.nextWeekReady) {
    const time = input.sundayTime ?? '17:00'
    validateTime(time)
    add('weekly', [sunday], { date: sunday, time }, 'Tu semana está lista', 'En Progreso puedes revisar el plan que empieza mañana.')
  }
  return [...reminders.values()].sort((a, b) => compareTime(a, b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/** Aplicar cancelaciones antes de programar. Solo se concilia el perfil indicado. */
export function reconcileReminders(input: ReminderInput, pending: readonly Reminder[]) {
  const next = planReminders(input)
  const previous = new Map(pending.filter(item => item.profileId === input.snapshot.profile.id)
    .map(item => [item.key, item]))
  const schedule: Reminder[] = []
  for (const reminder of next) {
    const old = previous.get(reminder.key)
    if (old && compareTime(old, reminder) === 0 && old.title === reminder.title && old.body === reminder.body) {
      previous.delete(reminder.key)
    } else {
      schedule.push(reminder)
    }
  }
  return { cancel: [...previous.keys()].sort(), schedule, next }
}
