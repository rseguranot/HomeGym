import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearAndroid, syncAndroid } from '../../src/reminders/android'
import type { Reminder } from '../../src/reminders'

const device = vi.hoisted(() => ({
  getPending: vi.fn(), getDeliveredNotifications: vi.fn(), removeDeliveredNotifications: vi.fn(),
  checkPermissions: vi.fn(), requestPermissions: vi.fn(), schedule: vi.fn(), cancel: vi.fn(),
}))
const platform = vi.hoisted(() => vi.fn())
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: platform } }))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: device }))

const meal: Reminder = { date: '2027-03-01', time: '12:30', kind: 'meal', key: 'persona:fruta',
  title: 'Detalle de prueba', body: 'Fruta de prueba', profileId: 'persona' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2027-03-01T07:00:00'))
  platform.mockReturnValue('android')
  device.getPending.mockResolvedValue({ notifications: [] })
  device.getDeliveredNotifications.mockResolvedValue({ notifications: [] })
  device.checkPermissions.mockResolvedValue({ display: 'granted' })
  device.schedule.mockImplementation(async ({ notifications }) => ({ notifications }))
})
afterEach(() => vi.useRealTimers())

it('la web nunca interactúa con el complemento', async () => {
  platform.mockReturnValue('web')
  expect(await syncAndroid('persona', [meal], true)).toBe('off')
  await clearAndroid()
  Object.values(device).forEach(fn => expect(fn).not.toHaveBeenCalled())
})

it('solo pide permiso por elección explícita y no pide alarmas exactas', async () => {
  device.checkPermissions.mockResolvedValue({ display: 'prompt' })
  expect(await syncAndroid('persona', [meal])).toBe('denied')
  expect(device.requestPermissions).not.toHaveBeenCalled()
  device.requestPermissions.mockResolvedValue({ display: 'granted' })
  expect(await syncAndroid('persona', [meal], true)).toBe('ready')
  const batch = device.schedule.mock.calls[0][0]
  expect(batch.notifications[0]).toMatchObject({ isExactNotification: false, foreground: false })
  expect(JSON.stringify(batch)).not.toMatch(/persona|fruta|de prueba/i)
  device.getPending.mockResolvedValue(batch)
  await syncAndroid('persona', [meal])
  expect(device.schedule).toHaveBeenCalledTimes(1)
})

it('no duplica el aviso al reabrir y cancela solo el propio al confirmar la comida', async () => {
  await syncAndroid('persona', [meal])
  const [created] = device.schedule.mock.calls[0][0].notifications
  device.getPending.mockResolvedValue({ notifications: [created, { id: 99 }] })
  await syncAndroid('persona', [meal])
  expect(device.cancel).not.toHaveBeenCalled()
  expect(device.schedule).toHaveBeenCalledTimes(1)
  await syncAndroid('persona', [])
  expect(device.cancel).toHaveBeenCalledWith({ notifications: [{ id: created.id }] })
})

it('actualiza el filtro de entrega en alarmas pendientes sin incluir datos del perfil', async () => {
  const quiet = { start: '22:00', end: '07:00' }
  expect(await syncAndroid('persona', [meal], false, quiet)).toBe('ready')
  const [first] = device.schedule.mock.calls[0][0].notifications
  expect(first.extra).toEqual({ at: expect.any(Number), homegymQuietStart: 1320, homegymQuietEnd: 420 })
  expect(JSON.stringify(first)).not.toMatch(/persona|fruta|de prueba/i)
  device.getPending.mockResolvedValue({ notifications: [first] })
  await syncAndroid('persona', [meal], false, quiet)
  expect(device.schedule).toHaveBeenCalledTimes(1)

  await syncAndroid('persona', [meal], false, { start: '21:00', end: '07:00' })
  expect(device.cancel).toHaveBeenLastCalledWith({ notifications: [{ id: first.id }] })
  const [second] = device.schedule.mock.calls[1][0].notifications
  expect(second.extra.homegymQuietStart).toBe(1260)
  device.getPending.mockResolvedValue({ notifications: [second] })
  await syncAndroid('persona', [meal])
  expect(device.cancel).toHaveBeenCalledTimes(2)
  expect(device.schedule.mock.calls[2][0].notifications[0].extra).toEqual({ at: first.extra.at })
})

it('al salir espera la programación pendiente y retira solo las notificaciones de HomeGym', async () => {
  device.schedule.mockImplementationOnce(async batch => {
    device.getPending.mockResolvedValue(batch)
    return batch
  })
  device.getDeliveredNotifications.mockResolvedValue({ notifications: [{ id: 12 }, { id: 41002 }] })
  await Promise.all([syncAndroid('persona', [meal]), clearAndroid()])
  expect(device.cancel).toHaveBeenCalledTimes(1)
  expect(device.removeDeliveredNotifications).toHaveBeenCalledWith({ notifications: [{ id: 41002 }] })
})

it('retira lo entregado aunque falle la consulta de pendientes al salir', async () => {
  device.getPending.mockRejectedValueOnce(new Error())
  device.getDeliveredNotifications.mockResolvedValue({ notifications: [{ id: 41001 }, { id: 5 }] })
  await expect(clearAndroid()).rejects.toThrow()
  expect(device.removeDeliveredNotifications).toHaveBeenCalledWith({ notifications: [{ id: 41001 }] })
})

it('espera la cancelación tardía antes de programar otro perfil aunque falle la bandeja', async () => {
  let finish!: () => void
  device.getPending.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ notifications: [{ id: 41001 }] })
  }))
  device.getDeliveredNotifications.mockRejectedValueOnce(new Error())
  const cleared = expect(clearAndroid()).rejects.toThrow()
  const next = syncAndroid('otro', [{ ...meal, profileId: 'otro' }])
  await vi.advanceTimersByTimeAsync(0)
  expect(device.checkPermissions).not.toHaveBeenCalled()
  finish()
  await cleared
  expect(await next).toBe('ready')
  expect(device.cancel).toHaveBeenCalledBefore(device.schedule)
})

it('detecta entregas incompletas y admite reintentar tras un fallo', async () => {
  device.schedule.mockResolvedValueOnce({ notifications: [] })
  expect(await syncAndroid('persona', [meal])).toBe('error')
  device.getPending.mockRejectedValueOnce(new Error())
  expect(await syncAndroid('persona', [meal])).toBe('error')
  expect(await syncAndroid('persona', [meal])).toBe('ready')
})
