import { Capacitor } from '@capacitor/core'
import { LocalNotifications as device } from '@capacitor/local-notifications'
import type { Reminder } from './index'
import { nativePlan } from './native-plan'
import { quietHours, type QuietHours } from './local'

export const isAndroid = () => Capacitor.getPlatform() === 'android'
type Status = 'off' | 'ready' | 'denied' | 'error'
const owned = ({ id }: { id: number }) => id >= 41000 && id < 42000

// El dispositivo comparte una cola entre perfiles. Cerrar sesión debe ganar
// incluso si había una solicitud de permiso o programación en curso.
let tail = Promise.resolve()
function enqueue<T>(task: () => Promise<T>) {
  const result = tail.then(task)
  tail = result.then(() => {}, () => {})
  return result
}

async function cancelPending() {
  const pending = (await device.getPending()).notifications.filter(owned)
  if (pending.length) await device.cancel({ notifications: pending.map(({ id }) => ({ id })) })
}

async function removeDelivered() {
  const delivered = (await device.getDeliveredNotifications()).notifications.filter(owned)
  if (delivered.length) await device.removeDeliveredNotifications({ notifications: delivered })
}

async function clear() {
  // Un fallo en una de las dos listas no debe impedir limpiar la otra.
  // Esperar ambas antes de dejar que el siguiente perfil programe su semana.
  const results = await Promise.allSettled([cancelPending(), removeDelivered()])
  if (results.some(result => result.status === 'rejected')) throw new Error('No se pudieron retirar todos los avisos.')
}

export function clearAndroid(): Promise<void> {
  return isAndroid() ? enqueue(clear) : Promise.resolve()
}

export function syncAndroid(profileId: string, reminders: readonly Reminder[], request = false, hours?: QuietHours): Promise<Status> {
  if (!isAndroid()) return Promise.resolve('off')
  return enqueue(async (): Promise<Status> => {
    try {
      let { display } = await device.checkPermissions()
      if (request && display !== 'granted') {
        display = (await device.requestPermissions()).display
      }
      if (display !== 'granted') {
        await clear()
        return 'denied'
      }
      const pending = (await device.getPending()).notifications.filter(owned)
      const quiet = quietHours(hours)
      const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
      const quietExtra = quiet ? { homegymQuietStart: minute(quiet.start), homegymQuietEnd: minute(quiet.end) } : {}
      const wanted = nativePlan(profileId, reminders, Date.now()).map(item => ({
        ...item, isExactNotification: false, foreground: false, extra: { at: item.schedule.at.getTime(), ...quietExtra },
      }))
      const keep = new Set(pending.filter(old => wanted.some(item =>
        old.id === item.id && old.extra?.at === item.extra.at && old.title === item.title &&
        old.body === item.body && old.extra?.homegymQuietStart === item.extra.homegymQuietStart &&
        old.extra?.homegymQuietEnd === item.extra.homegymQuietEnd)).map(item => item.id))
      const cancel = pending.filter(item => !keep.has(item.id)).map(({ id }) => ({ id }))
      if (cancel.length) await device.cancel({ notifications: cancel })
      const notifications = wanted.filter(item => !keep.has(item.id) && item.extra.at > Date.now())
      if (notifications.length) {
        const result = await device.schedule({ notifications })
        if (notifications.some(item => !result.notifications.some(row => row.id === item.id))) throw new Error()
      }
      return 'ready'
    } catch {
      // Evitar conservar un horario que ya cambió después de un fallo parcial.
      await clear().catch(() => {})
      return 'error'
    }
  })
}
