// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../../src/contracts'
import { changeBreak } from '../../src/domain/breaks'
import { generatePlan } from '../../src/domain/plan'
import { loadFood } from '../../src/integration/food'
import { clearAndroid, isAndroid, syncAndroid } from '../../src/reminders/android'
import { ReminderPanel } from '../../src/ui/ReminderPanel'
import { example } from '../domain/example'

vi.mock('../../src/reminders/android', () => ({
  isAndroid: vi.fn(), syncAndroid: vi.fn(), clearAndroid: vi.fn(),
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

describe('Avisos con la app cerrada en Mis recordatorios', () => {
  it('conserva la revisión del borrador al volver de otro equipo y separa permisos de horarios', async () => {
    const snapshot = week()
    const view = { status: 'active' as const, name: 'Ana', email: 'ana@example.test', snapshot }
    const initial = { view, reminders: { revision: 1, preferences: { workout: true, mealTimes: {} } } }
    const changed = { view, reminders: { revision: 2, preferences: { workout: false, mealTimes: {} } } }
    const remote = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(changed)
      .mockRejectedValueOnce(new Error('409')).mockResolvedValue(changed)
    await act(async () => { render(<ReminderPanel snapshot={snapshot} home remote={remote} />) })
    open()
    expect(screen.queryByText(background)).toBeNull()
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
    expect(sync).not.toHaveBeenCalled()
    expect(clearAndroid).not.toHaveBeenCalled()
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
    expect(sync).toHaveBeenCalledWith('ana', expect.any(Array), true)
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
    expect(sync).toHaveBeenLastCalledWith('ana', remaining, false)

    const paused = changeBreak(snapshot, { type: 'trainingBreak', from: monday, through: monday, paused: true })
    view.rerender(<ReminderPanel snapshot={paused} food={recorded} home={false} />)
    const afterBreak = remaining.filter(item => item.date !== monday || item.kind !== 'workout')
    expect(sync).toHaveBeenLastCalledWith('ana', afterBreak, false)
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
    expect(sync).toHaveBeenCalledWith('ana', expect.any(Array), false)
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
    expect(sync).toHaveBeenCalledWith('ana', expect.any(Array), true)
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    await act(async () => { fireEvent(document, new Event('visibilitychange')) })
    expect(sync).toHaveBeenLastCalledWith('ana', expect.any(Array), false)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
