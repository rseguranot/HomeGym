import { slots } from '../food/catalog'
import { quietHours, validateTime, type QuietHours } from './local'

export type Preferences = {
  background?: boolean
  weight?: boolean
  measures?: boolean
  photos?: boolean
  workout: boolean
  weekly?: boolean
  quietHours?: QuietHours
  mealTimes: Record<string, string>
}

const preferencesKey = (profileId: string) => 'hg-demo-reminders:preferences:' + profileId
const deliveredKey = (key: string) => 'hg-demo-reminders:delivered:' + key
const validId = (value: string) => typeof value === 'string' && value.trim().length > 0

function record(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function preferences(value: unknown, mode: 'read' | 'write'): Preferences {
  const { workout, mealTimes, weekly, background, quietHours: quiet } = record(value) ? value : {}
  const validMeals = record(mealTimes)
  if (mode === 'write' && (typeof workout !== 'boolean' || !validMeals)) {
    throw new Error('Revisa las preferencias de avisos.')
  }
  const result: Preferences = { workout: typeof workout === 'boolean' ? workout : true, mealTimes: {} }
  if (typeof weekly === 'boolean') result.weekly = weekly
  if (quiet !== undefined) {
    const hours = quietHours(quiet)
    if (hours) result.quietHours = hours
    else if (mode === 'write') throw new Error('Revisa las horas de silencio.')
  }
  if (background === true) result.background = true
  if (record(value) && value.weight === true) result.weight = true
  if (record(value) && value.measures === true) result.measures = true
  if (record(value) && value.photos === true) result.photos = true
  if (!validMeals) return result

  // Un turno dañado no debe reactivar los entrenamientos ni borrar los demás horarios.
  for (const [slot, time] of Object.entries(mealTimes)) {
    try {
      if (!slots.includes(slot) || typeof time !== 'string') {
        throw new Error('Revisa el turno y la hora del aviso de comida.')
      }
      validateTime(time)
      result.mealTimes[slot] = time
    } catch (error) {
      if (mode === 'write') throw error
    }
  }
  return result
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch (cause) {
    throw new Error('No se pudieron guardar los avisos en este dispositivo.', { cause })
  }
}

export function loadPreferences(profileId: string): Preferences {
  try {
    const raw = validId(profileId) ? localStorage.getItem(preferencesKey(profileId)) : null
    return raw === null ? preferences(undefined, 'read') : decodePreferences(raw)
  } catch {
    return { workout: true, mealTimes: {} }
  }
}

export function decodePreferences(raw: string): Preferences {
  return preferences(JSON.parse(raw), 'read')
}

export function encodePreferences(value: Preferences): string {
  return JSON.stringify(preferences(value, 'write'))
}

export function savePreferences(profileId: string, prefs: Preferences): void {
  if (!validId(profileId)) throw new Error('Falta el perfil para guardar los avisos.')
  write(preferencesKey(profileId), encodePreferences(prefs))
}

// La clave de planReminders ya identifica el perfil y la fecha. Solo se guarda la marca.
export function wasDelivered(key: string): boolean {
  try {
    return validId(key) && localStorage.getItem(deliveredKey(key)) === '1'
  } catch {
    return false
  }
}

export function markDelivered(key: string): void {
  if (!validId(key)) throw new Error('Falta identificar el aviso entregado.')
  write(deliveredKey(key), '1')
}
