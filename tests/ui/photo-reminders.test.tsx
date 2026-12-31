// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { LocalNotificationSchema } from '@capacitor/local-notifications'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { Snapshot } from '../../src/contracts'
import type { AccountCommand, AccountResult, ReminderSettings } from '../../src/contracts/accounts'
import { generatePlan } from '../../src/domain/plan'
import type { Journal } from '../../src/progress/journal'
import { setBackground } from '../../src/reminders/account-device'
import { clearAndroid } from '../../src/reminders/android'
import { ReminderPanel, type ReadPhotoDates } from '../../src/ui/ReminderPanel'
import { example } from '../domain/example'

const notifications = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getPending: vi.fn(),
  getDeliveredNotifications: vi.fn(),
  removeDeliveredNotifications: vi.fn(),
  schedule: vi.fn(),
  cancel: vi.fn(),
}))

vi.mock('@capacitor/core', async importOriginal => {
  const original = await importOriginal<typeof import('@capacitor/core')>()
  return { ...original, Capacitor: { ...original.Capacitor, getPlatform: () => 'android' } }
})
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: notifications }))

const dialog = HTMLDialogElement.prototype
const needsDialog = !dialog.showModal
beforeAll(() => {
  if (needsDialog) {
    dialog.showModal = function () { this.open = true }
    dialog.close = function () { this.open = false }
  }
})
afterAll(() => {
  if (needsDialog) {
    Reflect.deleteProperty(dialog, 'showModal')
    Reflect.deleteProperty(dialog, 'close')
  }
})

const morning = new Date(2027, 0, 3, 8)
const photoDate = '2027-01-03'
const due = new Date(2027, 0, 3, 9, 30)
const caption = 'Fotos mensuales'
const preview = /Si quieres, agrega una foto en Progreso/
let pending: LocalNotificationSchema[]
let permission: 'prompt' | 'granted'

beforeEach(() => {
  vi.setSystemTime(morning)
  pending = []
  permission = 'granted'
  notifications.checkPermissions.mockImplementation(async () => ({ display: permission }))
  notifications.requestPermissions.mockImplementation(async () => {
    permission = 'granted'
    return { display: permission }
  })
  notifications.getPending.mockImplementation(async () => ({ notifications: pending }))
  notifications.getDeliveredNotifications.mockResolvedValue({ notifications: [] })
  notifications.removeDeliveredNotifications.mockResolvedValue(undefined)
  notifications.schedule.mockImplementation(async ({ notifications: added }: { notifications: LocalNotificationSchema[] }) => {
    pending = [...pending, ...added]
    return { notifications: added.map(({ id }) => ({ id })) }
  })
  notifications.cancel.mockImplementation(async ({ notifications: removed }: { notifications: { id: number }[] }) => {
    pending = pending.filter(item => !removed.some(({ id }) => id === item.id))
  })
})
afterEach(async () => {
  cleanup()
  await clearAndroid()
  localStorage.clear()
  vi.resetAllMocks()
  vi.useRealTimers()
})

function account(id: string, { age = 25, photos = false, metrics = false, weekly = false }: {
  age?: number; photos?: boolean; metrics?: boolean; weekly?: boolean
} = {}) {
  const profile = { id, name: 'Perfil ficticio de fotos', email: id + '@example.test' }
  const answers = { ...example, age }
  const active = generatePlan(id, answers, 1, morning)
  const snapshot: Snapshot = { profile, answers, active, revision: 2, step: 0 }
  const view = { status: 'active' as const, name: profile.name, email: profile.email, snapshot }
  let reminders: ReminderSettings = { revision: 0, preferences: { workout: false, weekly, photos, mealTimes: {},
    ...(metrics && { weight: true, measures: true }) } }
  const journal = vi.fn<(signal?: AbortSignal) => Promise<Journal>>().mockResolvedValue({ revision: 0, records: [] })
  const remote = vi.fn(async (command: AccountCommand, signal?: AbortSignal): Promise<AccountResult> => {
    if (command.type === 'saveReminders') {
      reminders = { revision: reminders.revision + 1, preferences: command.preferences }
    } else if (command.type === 'readJournal' && metrics) {
      return { view, journal: await journal(signal) }
    } else if (command.type !== 'readReminders') {
      throw new Error('Comando inesperado en los recordatorios de prueba.')
    }
    return { view, reminders }
  })
  const panel = (reader?: ReadPhotoDates) => <ReminderPanel snapshot={snapshot} home remote={remote} readPhotoDates={reader} />
  return { remote, panel, journal }
}

function pendingDates() {
  let resolve!: (dates: readonly string[]) => void
  const response = new Promise<readonly string[]>(done => { resolve = done })
  return { read: vi.fn<ReadPhotoDates>(() => response), resolve }
}

const button = (name: string) => screen.getByRole('button', { name })
const option = () => screen.getByRole('checkbox', { name: caption })
const open = () => fireEvent.click(button('Mis recordatorios'))
const close = () => fireEvent.click(button('Cerrar'))
const changed = () => window.dispatchEvent(new Event('homegym:photo-dates'))

it('consulta al optar por las fotos, programa un aviso genérico y lo retira al guardar una foto', async () => {
  permission = 'prompt'
  const owner = account('ana')
  const empty = pendingDates()
  const afterPhoto = pendingDates()
  const reader = vi.fn<ReadPhotoDates>().mockImplementationOnce(empty.read).mockImplementationOnce(afterPhoto.read)
  await act(async () => { render(owner.panel(reader)) })
  open()
  expect(option()).not.toBeChecked()
  await act(async () => { changed() })
  expect(reader).not.toHaveBeenCalled()
  expect(notifications.schedule).not.toHaveBeenCalled()

  fireEvent.click(option())
  fireEvent.click(screen.getByRole('checkbox', { name: 'Avisos con la app cerrada' }))
  expect(reader).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(button('Guardar avisos')) })
  expect(owner.remote).toHaveBeenLastCalledWith({
    type: 'saveReminders', revision: 0,
    preferences: { workout: false, weekly: false, photos: true, mealTimes: {} },
  })
  expect(reader).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal))
  expect(notifications.requestPermissions).toHaveBeenCalledOnce()
  expect(notifications.schedule).not.toHaveBeenCalled()
  open()
  expect(screen.queryByText(preview)).not.toBeInTheDocument()

  await act(async () => { empty.resolve([]) })
  expect(screen.getByText(preview)).toBeVisible()
  expect(notifications.schedule).toHaveBeenCalledExactlyOnceWith({ notifications: [{
    id: expect.any(Number),
    title: 'HomeGym',
    body: 'Revisa tu progreso mensual.',
    foreground: false,
    isExactNotification: false,
    schedule: { at: due },
    extra: { at: due.getTime() },
  }] })
  const [{ id }] = pending
  close()

  await act(async () => { changed() })
  expect(reader).toHaveBeenCalledTimes(2)
  expect(reader.mock.calls[0][0].aborted).toBe(true)
  await act(async () => { afterPhoto.resolve([photoDate]) })
  await waitFor(() => expect(notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id }] }))
  expect(pending).toEqual([])
  expect(notifications.schedule).toHaveBeenCalledOnce()
  expect(notifications.requestPermissions).toHaveBeenCalledOnce()
  open()
  expect(option()).toBeChecked()
  expect(screen.queryByText(preview)).not.toBeInTheDocument()
})

it.each(['rechazo', 'fecha inválida'] as const)('omite el aviso si la lectura devuelve %s', async outcome => {
  setBackground('ana', true)
  const reader = vi.fn<ReadPhotoDates>()
  if (outcome === 'rechazo') reader.mockRejectedValue(new Error('Galería ficticia no disponible'))
  else reader.mockResolvedValue(['fecha-inválida'])
  await act(async () => { render(account('ana', { photos: true }).panel(reader)) })
  open()
  expect(option()).toBeChecked()
  expect(reader).toHaveBeenCalledOnce()
  expect(screen.queryByText(preview)).not.toBeInTheDocument()
  expect(notifications.schedule).not.toHaveBeenCalled()
})

it.each(['focus', 'online'])('al reconectar con una lectura pendiente de %s retira los avisos atendidos y conserva el cierre semanal', async event => {
  setBackground('ana', true)
  const owner = account('ana', { photos: true, metrics: true, weekly: true })
  const stalePhotos = pendingDates()
  const reader = vi.fn<ReadPhotoDates>().mockResolvedValueOnce([]).mockImplementationOnce(stalePhotos.read)
    .mockResolvedValue([photoDate])
  let finishJournal!: (value: Journal) => void
  owner.journal.mockResolvedValueOnce({ revision: 0, records: [] })
    .mockImplementationOnce(() => new Promise(resolve => { finishJournal = resolve }))
    .mockResolvedValue({ revision: 1, records: [{
      date: photoDate, adult: true, weight: { value: 140, unit: 'lb' }, measures: { waist: 75 },
    }] })

  await act(async () => { render(owner.panel(reader)) })
  await waitFor(() => expect(pending).toHaveLength(4))
  const weekly = pending.find(item => item.title === 'Nueva semana disponible')!
  expect(weekly).toBeDefined()
  await act(async () => { window.dispatchEvent(new Event(event)) })
  const staleJournalSignal = owner.journal.mock.calls[1][0]
  await act(async () => {
    if (event === 'online') window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('online'))
  })
  expect(stalePhotos.read.mock.calls[0][0].aborted).toBe(true)
  expect(staleJournalSignal?.aborted).toBe(true)
  expect(reader).toHaveBeenCalledTimes(3)
  expect(owner.journal).toHaveBeenCalledTimes(3)
  await waitFor(() => expect(pending).toEqual([weekly]))
  await act(async () => {
    stalePhotos.resolve([])
    finishJournal({ revision: 0, records: [] })
  })
  expect(pending).toEqual([weekly])
  expect(notifications.requestPermissions).not.toHaveBeenCalled()
})

it.each(['menor', 'sin acceso a fotos'] as const)('una cuenta %s no puede consultar fechas ni anunciar fotos', async scope => {
  setBackground('ana', true)
  const reader = vi.fn<ReadPhotoDates>().mockResolvedValue([])
  const owner = account('ana', { photos: true, age: scope === 'menor' ? 17 : 25 })
  await act(async () => { render(owner.panel(scope === 'menor' ? reader : undefined)) })
  open()
  await act(async () => { changed() })
  expect(screen.queryByRole('checkbox', { name: caption })).not.toBeInTheDocument()
  expect(screen.queryByText(preview)).not.toBeInTheDocument()
  expect(reader).not.toHaveBeenCalled()
  expect(notifications.schedule).not.toHaveBeenCalled()
})

it.each(['lector', 'perfil'] as const)('ignora una lista de fotos tardía al cambiar de %s', async scope => {
  setBackground('ana', true)
  setBackground('eva', true)
  const source = account('ana', { photos: true })
  const destination = scope === 'perfil' ? account('eva', { photos: true }) : source
  const delayed = pendingDates()
  const current = vi.fn<ReadPhotoDates>().mockResolvedValue([photoDate])
  const view = render(source.panel(delayed.read))
  await waitFor(() => expect(delayed.read).toHaveBeenCalledOnce())
  expect(notifications.schedule).not.toHaveBeenCalled()
  const [[signal]] = delayed.read.mock.calls

  await act(async () => { view.rerender(destination.panel(current)) })
  expect(signal.aborted).toBe(true)
  expect(current).toHaveBeenCalledOnce()
  open()
  expect(option()).toBeChecked()
  expect(screen.queryByText(preview)).not.toBeInTheDocument()
  await act(async () => { delayed.resolve([]) })
  expect(screen.queryByText(preview)).not.toBeInTheDocument()
  expect(notifications.schedule).not.toHaveBeenCalled()
})
