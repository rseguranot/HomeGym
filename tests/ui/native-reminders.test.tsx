// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../../src/contracts'
import { changeBreak } from '../../src/domain/breaks'
import { generatePlan } from '../../src/domain/plan'
import { loadFood } from '../../src/integration/food'
import { clearAndroid, isAndroid, syncAndroid } from '../../src/reminders/android'
import { setBackground } from '../../src/reminders/account-device'
import { hasNativeDemoPreferences, restoreNativeDemoPreferences, saveNativeDemoPreferences } from '../../src/reminders/demo-native'
import { savePreferences } from '../../src/reminders/preferences'
import { ReminderPanel } from '../../src/ui/ReminderPanel'
import { example } from '../domain/example'

vi.mock('../../src/reminders/android', () => ({
  isAndroid: vi.fn(), syncAndroid: vi.fn(), clearAndroid: vi.fn(),
}))
vi.mock('../../src/reminders/demo-native', () => ({
  hasNativeDemoPreferences: vi.fn(), restoreNativeDemoPreferences: vi.fn(), saveNativeDemoPreferences: vi.fn(),
}))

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

const monday = '2026-12-14'
const background = 'Avisos con la app cerrada'
const sync = vi.mocked(syncAndroid)

beforeEach(() => {
  vi.setSystemTime(new Date(monday + 'T06:00:00'))
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.mocked(isAndroid).mockReturnValue(true)
  vi.mocked(clearAndroid).mockResolvedValue(undefined)
  sync.mockResolvedValue('ready')
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function week(id = 'ana'): Snapshot {
  const profile = { id, name: 'Perfil de prueba', email: id + '@example.test' }
  const active = generatePlan(id, example, 1)
  return { profile, answers: example, active, revision: 2, step: 0 }
}

const checkbox = (name: string) => screen.getByRole('checkbox', { name })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const open = () => click('Mis recordatorios')
const save = () => act(async () => { click('Guardar avisos') })

function account(id = 'ana') {
  const snapshot = week(id)
  const view = { status: 'active' as const, name: snapshot.profile.name, email: snapshot.profile.email, snapshot }
  const initial = { view, reminders: { revision: 1, preferences: { workout: true, mealTimes: {} } } }
  const remote = vi.fn().mockResolvedValue(initial)
  const panel = <ReminderPanel key={id} snapshot={snapshot} home remote={remote} />
  return { panel, remote, initial }
}

async function pendingActivation() {
  const { panel, remote, initial } = account()
  const app = render(panel)
  await screen.findByRole('button', { name: 'Mis recordatorios' })
  open()
  expect(checkbox(background)).not.toBeChecked()
  fireEvent.click(checkbox(background))
  fireEvent.click(checkbox('Cierre semanal'))
  const preferences = { ...initial.reminders.preferences, weekly: false }
  const saved = { view: initial.view, reminders: { revision: 2, preferences } }
  let approve!: () => void
  let reject!: () => void
  remote.mockImplementationOnce(() => new Promise((resolve, fail) => {
    approve = () => { remote.mockResolvedValue(saved); resolve(saved) }
    reject = () => fail(new Error('Sin conexión'))
  }))
  await save()
  expect(remote.mock.calls).toStrictEqual([
    [{ type: 'readReminders' }, expect.any(AbortSignal)],
    [{ type: 'saveReminders', revision: 1, preferences }],
  ])
  expect(sync).not.toHaveBeenCalled()
  return { app, panel, remote, saved, approve, reject }
}

describe('Preferencias duraderas de la demo de Android', () => {
  it('espera el guardado antes de cerrar y conserva apagado aunque localStorage aún diga encendido', async () => {
    const snapshot = week()
    const legacy = { workout: true, weekly: true, mealTimes: {}, background: true }
    savePreferences('ana', legacy)
    vi.mocked(hasNativeDemoPreferences).mockReturnValue(true)
    vi.mocked(restoreNativeDemoPreferences).mockResolvedValueOnce(legacy)
    let persist!: () => void
    vi.mocked(saveNativeDemoPreferences).mockImplementationOnce((_profileId, preferences) => new Promise(resolve => {
      persist = () => {
        vi.mocked(restoreNativeDemoPreferences).mockResolvedValueOnce(preferences)
        resolve()
      }
    }))
    const app = render(<ReminderPanel snapshot={snapshot} home />)
    await waitFor(() => expect(sync).toHaveBeenCalled())
    open()
    expect(checkbox(background)).toBeChecked()
    fireEvent.click(checkbox(background))
    await save()
    expect(screen.getByRole('button', { name: 'Guardar avisos' })).toBeDisabled()
    expect(clearAndroid).not.toHaveBeenCalled()
    await act(async () => { persist() })
    expect(screen.queryByRole('dialog', { name: 'Mis recordatorios' })).toBeNull()
    expect(clearAndroid).toHaveBeenCalled()
    app.unmount()

    sync.mockClear()
    render(<ReminderPanel snapshot={snapshot} home />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mis recordatorios' })).toBeEnabled())
    open()
    expect(checkbox(background)).not.toBeChecked()
    expect(sync).not.toHaveBeenCalled()
  })

  it('retira avisos si la restauración falla y permite consultar de nuevo sin programar con el dato anterior', async () => {
    vi.mocked(hasNativeDemoPreferences).mockReturnValue(true)
    vi.mocked(restoreNativeDemoPreferences).mockRejectedValueOnce(new Error('Lectura interrumpida'))
      .mockResolvedValueOnce({ workout: true, mealTimes: {} })
    savePreferences('ana', { workout: true, mealTimes: {}, background: true })
    render(<ReminderPanel snapshot={week()} home />)
    await screen.findByRole('button', { name: 'Volver a leer los avisos guardados en Android' })
    expect(screen.getByRole('button', { name: 'Mis recordatorios' })).toBeDisabled()
    expect(clearAndroid).toHaveBeenCalled()
    expect(sync).not.toHaveBeenCalled()
    click('Volver a leer los avisos guardados en Android')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mis recordatorios' })).toBeEnabled())
    open()
    expect(checkbox(background)).not.toBeChecked()
    expect(sync).not.toHaveBeenCalled()
  })
})

describe('Avisos con la app cerrada en Mis recordatorios', () => {
  it.each(['guardado', 'horarios distintos', 'revisión posterior', 'otro titular'] as const)(
    'consulta el estado tras perder la respuesta al guardar, caso %s', async scenario => {
      const { panel, remote, initial } = account()
      await act(async () => { render(panel) })
      open()
      fireEvent.click(checkbox(background))
      fireEvent.click(checkbox('Cierre semanal'))
      const preferences = { weekly: false, mealTimes: {}, workout: true }
      const view = scenario === 'otro titular' ? account('juan').initial.view : initial.view
      remote.mockRejectedValueOnce(new TypeError('Respuesta perdida')).mockResolvedValueOnce({ view, reminders: {
        revision: scenario === 'revisión posterior' ? 3 : 2,
        preferences: scenario === 'horarios distintos' ? { ...preferences, workout: false } : preferences,
      } })
      await save()
      expect(remote.mock.calls).toEqual([
        [{ type: 'readReminders' }, expect.any(AbortSignal)], [{ type: 'saveReminders', revision: 1, preferences }],
        [{ type: 'readReminders' }, expect.any(AbortSignal)],
      ])
      if (scenario === 'guardado') {
        expect(screen.queryByRole('dialog', { name: 'Mis recordatorios' })).toBeNull()
        expect(sync).toHaveBeenCalledWith('ana', expect.any(Array), true, undefined)
        expect(sync.mock.lastCall![1].every(item => item.kind !== 'weekly')).toBe(true)
        return
      }
      expect(screen.getByRole('dialog', { name: 'Mis recordatorios' })).toBeVisible()
      expect(screen.getByRole('alert')).toHaveTextContent('No pudimos confirmar los cambios')
      expect(sync).not.toHaveBeenCalled()
  })

  it('permite consultar el silencio sin repetir el guardado cuando se pierden ambas respuestas', async () => {
    const { panel, remote, initial } = account()
    await act(async () => { render(panel) })
    open()
    fireEvent.click(checkbox(background))

    // La lectura por foco se inició antes del guardado y vuelve tarde.
    let finish!: (value: typeof initial) => void
    remote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    const priorRead: AbortSignal = remote.mock.calls.at(-1)![1]
    remote.mockRejectedValueOnce(new TypeError('Respuesta perdida'))
      .mockRejectedValueOnce(new DOMException('Consulta interrumpida', 'TimeoutError'))
    await save()
    expect(screen.getByRole('alert')).toHaveTextContent('No pudimos confirmar los cambios')
    click('Cerrar')
    const retry = 'Volver a consultar mis recordatorios'
    expect(priorRead.aborted).toBe(true)
    expect(screen.getByRole('button', { name: retry })).toBeVisible()
    await act(async () => { finish(initial) })
    expect(screen.getByRole('button', { name: retry })).toBeVisible()

    const quietHours = { start: '00:00', end: '12:00' }
    remote.mockResolvedValueOnce({ view: initial.view, reminders: {
      revision: 3, preferences: { ...initial.reminders.preferences, quietHours, workout: false },
    } })
    await act(async () => { click(retry) })
    expect(screen.queryByRole('button', { name: retry })).toBeNull()
    open()
    expect(screen.getByText('12:00 AM – 12:00 PM')).toBeVisible()
    expect(checkbox('Entrenamiento')).not.toBeChecked()
    expect(checkbox(background)).not.toBeChecked()
    expect(sync).not.toHaveBeenCalled()
    expect(remote.mock.calls.map(([cmd]) => cmd.type)).toEqual([
      'readReminders', 'readReminders', 'saveReminders', 'readReminders', 'readReminders',
    ])
  })

  it('cancela la consulta de confirmación si se sale antes de recibirla', async () => {
    const { panel, remote, initial } = account()
    const app = render(panel)
    await screen.findByRole('button', { name: 'Mis recordatorios' })
    open()
    fireEvent.click(checkbox(background))
    let complete!: () => void
    remote.mockRejectedValueOnce(new DOMException('Tiempo agotado', 'TimeoutError'))
      .mockImplementationOnce(() => new Promise(resolve => {
        complete = () => resolve({ ...initial, reminders: { ...initial.reminders, revision: 2 } })
      }))
    await save()
    const signal: AbortSignal = remote.mock.calls.at(-1)![1]
    expect(signal.aborted).toBe(false)
    app.unmount()
    expect(signal.aborted).toBe(true)
    await act(async () => { complete() })
    expect(sync).not.toHaveBeenCalled()
  })

  it('retira del plan los avisos en silencio y envía el intervalo al adaptador de Android', () => {
    const quietHours = { start: '07:00', end: '08:00' }
    savePreferences('ana', { workout: true, mealTimes: {}, background: true, quietHours })
    render(<ReminderPanel snapshot={week()} home />)
    expect(sync).toHaveBeenCalledWith('ana', expect.arrayContaining([
      expect.objectContaining({ kind: 'weekly', time: '17:00' }),
    ]), false, quietHours)
    expect(sync.mock.lastCall![1].some(reminder => reminder.kind === 'workout')).toBe(false)
  })

  it('conserva la revisión del borrador al volver de otro equipo y separa permisos de horarios', async () => {
    const { panel, initial, remote } = account()
    const changed = { view: initial.view, reminders: { revision: 2, preferences: { workout: false, mealTimes: {} } } }
    remote.mockResolvedValueOnce(initial).mockResolvedValueOnce(changed)
      .mockRejectedValueOnce(new Error('409')).mockResolvedValue(changed)
    await act(async () => { render(panel) })
    open()
    expect(checkbox(background)).toBeVisible()
    expect(checkbox(background)).not.toBeChecked()
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(checkbox('Entrenamiento')).toBeChecked()
    await save()
    expect(remote).toHaveBeenNthCalledWith(3, {
      type: 'saveReminders', revision: 1, preferences: initial.reminders.preferences,
    })
    expect(screen.getByRole('alert')).toHaveTextContent('No se guardaron')
    click('Cerrar')
    open()
    expect(checkbox('Entrenamiento')).not.toBeChecked()
    expect(checkbox(background)).not.toBeChecked()
    expect(sync).not.toHaveBeenCalled()
  })

  it('reemplaza la lectura interrumpida al recuperar red y aplica los avisos vigentes una vez', async () => {
    const { panel, remote, initial } = account()
    setBackground('ana', true)
    await act(async () => { render(panel) })
    open()
    expect(checkbox('Entrenamiento')).toBeChecked()
    sync.mockClear()
    let rejectStale!: (error: Error) => void
    let fresh!: (settings: typeof initial) => void
    remote.mockImplementationOnce(() => new Promise((_, reject) => { rejectStale = reject }))
      .mockImplementationOnce(() => new Promise(resolve => { fresh = resolve }))
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    const interrupted: AbortSignal = remote.mock.calls.at(-1)![1]
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('focus'))
    })
    expect(interrupted.aborted).toBe(true)
    expect(remote.mock.calls.map(([command]) => command.type)).toEqual(['readReminders', 'readReminders', 'readReminders'])
    expect(sync).not.toHaveBeenCalled()
    const changed = { view: initial.view, reminders: { revision: 2, preferences: { workout: false, mealTimes: {} } } }
    await act(async () => { fresh(changed) })
    await act(async () => { rejectStale(new TypeError('Sin conexión')) })
    expect(screen.queryByRole('button', { name: 'Volver a consultar mis recordatorios' })).not.toBeInTheDocument()
    expect(sync).toHaveBeenCalledOnce()
    expect(sync.mock.lastCall![1].some(item => item.kind === 'workout')).toBe(false)
    expect(checkbox('Entrenamiento')).toBeChecked()
    click('Cerrar')
    open()
    expect(checkbox('Entrenamiento')).not.toBeChecked()
  })

  it('una segunda reconexión aplica el silencio nuevo sin esperar la primera lectura', async () => {
    const { panel, remote, initial } = account()
    setBackground('ana', true)
    await act(async () => { render(panel) })
    sync.mockClear()
    const quietHours = { start: '22:00', end: '08:00' }
    let release!: (value: typeof initial) => void
    remote.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
      .mockResolvedValueOnce({ view: initial.view, reminders: {
        revision: 2, preferences: { ...initial.reminders.preferences, quietHours },
      } })
    await act(async () => { window.dispatchEvent(new Event('online')) })
    const stale: AbortSignal = remote.mock.lastCall![1]
    await act(async () => {
      window.dispatchEvent(new Event('offline'))
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('online'))
    })
    expect(stale.aborted).toBe(true)
    expect(remote).toHaveBeenCalledTimes(3)
    await act(async () => { release(initial) })
    expect(sync).toHaveBeenCalledExactlyOnceWith('ana', expect.any(Array), false, quietHours)
    expect(sync.mock.lastCall![1].some(item => item.kind === 'workout')).toBe(false)
  })

  it('activa solo tras guardar la cuenta, recuerda el permiso por perfil y limpia los avisos al apagarlo', async () => {
    const { app, panel, remote, saved, approve } = await pendingActivation()
    await act(async () => { approve() })
    expect(sync).toHaveBeenCalledWith('ana', expect.arrayContaining([
      expect.objectContaining({ profileId: 'ana', kind: 'workout', time: '07:15' }),
    ]), true, undefined)
    expect(sync.mock.lastCall![1].some(row => row.kind === 'weekly')).toBe(false)
    expect(sync.mock.calls.filter(([, , request]) => request)).toHaveLength(1)
    sync.mockClear()

    const other = account('juan')
    await act(async () => { app.rerender(other.panel) })
    open()
    expect(checkbox(background)).not.toBeChecked()
    expect(sync).not.toHaveBeenCalled()
    await act(async () => { app.rerender(panel) })
    expect(sync).toHaveBeenCalledWith('ana', expect.any(Array), false, undefined)
    expect(sync.mock.calls.some(([, , request]) => request)).toBe(false)
    open()
    expect(checkbox(background)).toBeChecked()
    expect(checkbox('Cierre semanal')).not.toBeChecked()

    sync.mockClear()
    vi.mocked(clearAndroid).mockClear()
    remote.mockResolvedValue({ view: saved.view, reminders: { ...saved.reminders, revision: 3 } })
    fireEvent.click(checkbox(background))
    await save()
    expect(remote.mock.lastCall).toStrictEqual([
      { type: 'saveReminders', revision: 2, preferences: saved.reminders.preferences },
    ])
    expect(clearAndroid).toHaveBeenCalled()
    app.unmount()
    await act(async () => { render(panel) })
    open()
    expect(checkbox(background)).not.toBeChecked()
    expect(sync).not.toHaveBeenCalled()
  })

  it('no activa Android si la cuenta rechaza los cambios', async () => {
    const { app, panel, reject } = await pendingActivation()
    await act(async () => { reject() })
    expect(screen.getByRole('alert')).toHaveTextContent('No se guardaron')
    app.unmount()
    await act(async () => { render(panel) })
    open()
    expect(checkbox(background)).not.toBeChecked()
    expect(checkbox('Cierre semanal')).toBeChecked()
    expect(sync).not.toHaveBeenCalled()
  })

  it('descarta la activación pendiente al salir aunque la cuenta termine de guardar los horarios', async () => {
    const { app, panel, approve } = await pendingActivation()
    vi.mocked(clearAndroid).mockClear()
    app.unmount()
    expect(clearAndroid).toHaveBeenCalled()
    await act(async () => { approve() })
    await act(async () => { render(panel) })
    open()
    expect(checkbox('Cierre semanal')).not.toBeChecked()
    expect(checkbox(background)).not.toBeChecked()
    expect(sync).not.toHaveBeenCalled()
  })

  it('en la web mantiene los avisos locales sin mostrar ni invocar los controles de Android', async () => {
    vi.mocked(isAndroid).mockReturnValue(false)
    render(<ReminderPanel snapshot={week()} home />)
    open()
    expect(screen.queryByRole('checkbox', { name: background })).not.toBeInTheDocument()
    fireEvent.click(checkbox('Entrenamiento'))
    await save()
    open()
    expect(checkbox('Entrenamiento')).not.toBeChecked()
    expect(sync).not.toHaveBeenCalled()
    expect(clearAndroid).not.toHaveBeenCalled()
  })

  it('empieza apagado y descarta la activación si se cierra sin guardar', async () => {
    render(<ReminderPanel snapshot={week()} home />)
    open()
    expect(checkbox(background)).not.toBeChecked()
    fireEvent.click(checkbox(background))
    click('Cerrar')
    open()
    expect(checkbox(background)).not.toBeChecked()
    await save()
    expect(sync).not.toHaveBeenCalled()
  })

  it('pide permiso al guardar y retira solo los avisos del desayuno confirmado y la sesión en descanso', async () => {
    const snapshot = week()
    const menu = await loadFood({ mode: 'demo', snapshot })
    const food = await menu.change({ type: 'portions', portions: 1 })
    if (food.status !== 'ready') throw new Error('Falta el menú de prueba.')
    const view = render(<ReminderPanel snapshot={snapshot} food={food} home />)
    open()
    fireEvent.click(checkbox('Desayuno'))
    fireEvent.click(checkbox(background))
    expect(sync).not.toHaveBeenCalled()
    await save()
    expect(sync).toHaveBeenCalledWith('ana', expect.any(Array), true, undefined)
    const initial = sync.mock.lastCall![1]
    expect(initial).toEqual(expect.arrayContaining([
      expect.objectContaining({ profileId: 'ana', date: monday, kind: 'workout', time: '07:15' }),
      expect.objectContaining({ profileId: 'ana', date: monday, kind: 'meal', title: 'Desayuno', time: '08:00' }),
      expect.objectContaining({ kind: 'weekly', date: '2026-12-20', time: '17:00' }),
    ]))

    view.rerender(<ReminderPanel snapshot={snapshot} food={food} home={false} />)
    const breakfast = food.draft(food.day(monday).planned[0].id)
    const review = food.review({ ...breakfast, ingredientsVerified: true, estimatedKcal: 250 })
    const recorded = await food.confirm(review, true)
    view.rerender(<ReminderPanel snapshot={snapshot} food={recorded} home={false} />)
    const remaining = initial.filter(item => item.date !== monday || item.title !== 'Desayuno')
    expect(sync).toHaveBeenLastCalledWith('ana', remaining, false, undefined)

    const paused = changeBreak(snapshot, { type: 'trainingBreak', from: monday, through: monday, paused: true })
    view.rerender(<ReminderPanel snapshot={paused} food={recorded} home={false} />)
    const afterBreak = remaining.filter(item => item.date !== monday || item.kind !== 'workout')
    expect(sync).toHaveBeenLastCalledWith('ana', afterBreak, false, undefined)
    expect(sync.mock.calls.filter(([, , request]) => request)).toHaveLength(1)
  })

  it('recupera la preferencia por perfil sin volver a pedir permiso y limpia los avisos al apagarla', async () => {
    const ana = week()
    const view = render(<ReminderPanel key="ana" snapshot={ana} home />)
    open()
    fireEvent.click(checkbox(background))
    await save()
    sync.mockClear()
    view.rerender(<ReminderPanel key="juan" snapshot={week('juan')} home />)
    open()
    expect(checkbox(background)).not.toBeChecked()
    expect(sync).not.toHaveBeenCalled()
    view.rerender(<ReminderPanel key="ana" snapshot={ana} home />)
    expect(sync).toHaveBeenCalledWith('ana', expect.any(Array), false, undefined)
    open()
    expect(checkbox(background)).toBeChecked()
    vi.clearAllMocks()
    fireEvent.click(checkbox(background))
    await save()
    expect(clearAndroid).toHaveBeenCalledOnce()
    expect(sync).not.toHaveBeenCalled()
  })

  it('descarta una respuesta de permiso que llega después de desactivar los avisos', async () => {
    let deny!: () => void
    sync.mockImplementationOnce(() => new Promise(resolve => { deny = () => resolve('denied') }))
    render(<ReminderPanel snapshot={week()} home />)
    open()
    fireEvent.click(checkbox(background))
    await save()
    open()
    fireEvent.click(checkbox(background))
    await save()
    await act(async () => { deny() })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(sync).toHaveBeenCalledOnce()
  })

  it.each([
    ['denied', /\bpermiso\b/i],
    ['error', /programar/i],
  ] as const)('informa el resultado %s y vuelve a comprobar los avisos al regresar a la app', async (status, message) => {
    sync.mockResolvedValueOnce(status)
    render(<ReminderPanel snapshot={week()} home />)
    open()
    fireEvent.click(checkbox(background))
    await save()
    expect(sync).toHaveBeenCalledWith('ana', expect.any(Array), true, undefined)
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    await act(async () => { fireEvent(document, new Event('visibilitychange')) })
    expect(sync).toHaveBeenLastCalledWith('ana', expect.any(Array), false, undefined)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
