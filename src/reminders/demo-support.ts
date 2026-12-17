import type { Support } from '../progress'
import { sundayOf } from './local'

type Target = 'luis' | 'carla'

const allowed: Record<Support, true> = {
  '👏': true,
  '💪': true,
  '❤️': true,
  '¡Buen trabajo!': true,
  '¡Vamos, tú puedes!': true,
}

function isSupport(value: unknown): value is Support {
  return typeof value === 'string' && Object.hasOwn(allowed, value)
}

function supportKey(profileId: string, monday: string, target: Target) {
  if (typeof profileId !== 'string' || !profileId.trim()) throw new Error('Falta el perfil.')
  if (target !== 'luis' && target !== 'carla') throw new Error('Elige a un familiar de la demo.')
  if (typeof monday !== 'string') throw new Error('Revisa la semana del tablón.')
  sundayOf(monday)
  return 'hg-demo-family:support:' + JSON.stringify([profileId, monday, target])
}

export function loadSupport(profileId: string, monday: string, target: Target): Support | undefined {
  try {
    const key = supportKey(profileId, monday, target)
    const value = localStorage.getItem(key)
    return isSupport(value) ? value : undefined
  } catch {
    return undefined
  }
}

export function saveSupport(profileId: string, monday: string, target: Target, support: Support | undefined): void {
  const key = supportKey(profileId, monday, target)
  if (support !== undefined && !isSupport(support)) throw new Error('Elige un mensaje de ánimo disponible.')
  try {
    if (support === undefined) localStorage.removeItem(key)
    else localStorage.setItem(key, support)
  } catch (cause) {
    const action = support === undefined ? 'quitar' : 'guardar'
    throw new Error(`No se pudo ${action} el mensaje de ánimo en este dispositivo.`, { cause })
  }
}
