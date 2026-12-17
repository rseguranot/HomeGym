import type { Reminder } from './index'
import { civilDate, validateTime } from './local'

type NativeReminder = { id: number; title: string; body: string; schedule: { at: Date } }

const firstId = 41000
const capacity = 1000
const monthlyProgress = { title: 'HomeGym', body: 'Revisa tu progreso mensual.' }
const messages = {
  weight: { title: 'HomeGym', body: 'Revisa tu progreso semanal.' },
  measures: monthlyProgress,
  photo: monthlyProgress,
  workout: { title: 'Recordatorio de entrenamiento', body: 'Abre HomeGym para ver la rutina.' },
  meal: { title: 'Recordatorio de comida', body: 'Consulta el menú en HomeGym.' },
  weekly: { title: 'Nueva semana disponible', body: 'Abre HomeGym para revisar el plan semanal.' },
} satisfies Record<Reminder['kind'], Pick<NativeReminder, 'title' | 'body'>>

function localInstant(date: string, time: string): Date | undefined {
  if (typeof date !== 'string') return
  try {
    const day = civilDate(date)
    validateTime(time)
    const at = new Date(date + 'T' + time + ':00')
    // El reloj local puede saltarse una hora o incluso un día. No trasladar ese aviso.
    if (at.getDate() === day.getUTCDate() && at.getHours() === Number(time.slice(0, 2)) &&
        at.getMinutes() === Number(time.slice(3))) return at
  } catch {
    // Un aviso dañado no debe impedir que se programen los demás.
    return
  }
}

function reserveId(key: string, used: Set<number>) {
  // FNV-1a sobre la clave estable. El orden del plan desempata las colisiones.
  let hash = 2166136261
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619)
  let slot = (hash >>> 0) % capacity
  while (used.has(firstId + slot)) slot = (slot + 1) % capacity
  const id = firstId + slot
  used.add(id)
  return id
}

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Solo fechas futuras en la zona del dispositivo. now se expresa en milisegundos. */
export function nativePlan(profileId: string, reminders: readonly Reminder[], now: number): NativeReminder[] {
  if (typeof profileId !== 'string' || !profileId.trim() || !Number.isFinite(now)) return []
  const upcoming = reminders.flatMap(({ profileId: owner, key, kind, date, time }) => {
    if (owner !== profileId || typeof key !== 'string' || !key.trim() ||
        typeof kind !== 'string' || !Object.hasOwn(messages, kind)) return []
    const at = localInstant(date, time)
    return at && at.getTime() > now ? [{ key, kind, at }] : []
  })
  upcoming.sort((a, b) => a.at.getTime() - b.at.getTime() || compare(a.key, b.key) || compare(a.kind, b.kind))

  const result: NativeReminder[] = []
  const seen = new Set<string>()
  const used = new Set<number>()
  for (const { key, kind, at } of upcoming) {
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ id: reserveId(key, used), ...messages[kind], schedule: { at } })
    if (result.length === capacity) break
  }
  return result
}
