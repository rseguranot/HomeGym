// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { openDB } from 'idb'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountRejection, type AccountCommand, type AccountResult } from '../../src/contracts/accounts'
import type { Journal } from '../../src/progress/journal'
import { trainingStore } from '../../src/training'
import { BodyJournal } from '../../src/ui/BodyJournal'

vi.mock('idb', () => ({ openDB: vi.fn() }))

const empty: Journal = { revision: 4, records: [] }
const day = { date: '2026-05-01', weight: { unit: 'lb', value: 150 }, measures: { waist: 72 } } as const
const saved: Journal = { revision: 5, records: [{ ...day, adult: true }] }
const demoChanged = vi.fn()

function result(journal = empty, id = 'ana', age = 24): AccountResult {
  const profile = { id, name: 'Perfil de prueba', email: id + '@example.test' }
  return { view: {
    status: 'active', name: profile.name, email: profile.email,
    snapshot: { profile, revision: 9, step: 0, answers: { age } },
  }, journal }
}

const transport = () => vi.fn<(cmd: AccountCommand, signal?: AbortSignal) => Promise<AccountResult>>()
function panel(remote: ReturnType<typeof transport>, id = 'ana', age = 24) {
  return <BodyJournal profileId={id} age={age} snapshot={result(empty, id, age).view.snapshot} remote={remote} />
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const history = async () => fireEvent.click(await screen.findByText(/^Historial de peso y medidas/))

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
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(trainingStore, 'conflictedWorkouts').mockResolvedValue([])
  vi.setSystemTime(new Date('2026-05-03T02:00:00Z'))
  localStorage.setItem('hg-demo-unit:ana', 'kg')
  window.addEventListener('homegym:journal', demoChanged)
})
afterEach(() => {
  cleanup()
  window.removeEventListener('homegym:journal', demoChanged)
  localStorage.removeItem('hg-demo-unit:ana')
  vi.useRealTimers()
  expect(openDB).not.toHaveBeenCalled()
  expect(demoChanged).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})

describe('Bitácora privada en la cuenta', () => {
  const entry = { id: 'plan:2026-04-27', date: '2026-04-27', title: 'Plan actual',
    kind: 'plan', detail: '3 sesiones previstas' } as const
  const toggleTimeline = async () => fireEvent.click(await screen.findByText('Línea de tiempo'))

  it('consulta bajo demanda, rechaza otra identidad y vuelve a consultar al reabrir', async () => {
    const send = transport().mockResolvedValueOnce(result())
      .mockResolvedValueOnce({ ...result(empty, 'otro'), timeline: [entry] })
      .mockResolvedValueOnce({ ...result(), timeline: [entry] })
    render(panel(send))
    await screen.findByText('Línea de tiempo')
    expect(send).toHaveBeenCalledTimes(1)
    await toggleTimeline()
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos consultar tu historial')
    expect(screen.queryByText(entry.title)).not.toBeInTheDocument()
    expect(trainingStore.conflictedWorkouts).not.toHaveBeenCalled()
    await toggleTimeline()
    await screen.findByText('Línea de tiempo')
    await vi.waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    await toggleTimeline()
    await screen.findByText(entry.title)
    expect(send).toHaveBeenLastCalledWith({ type: 'progressTimeline' }, expect.any(AbortSignal))
    expect(trainingStore.conflictedWorkouts).toHaveBeenCalledExactlyOnceWith('ana')
  })

  it('descarta la línea de tiempo pendiente al cambiar de cuenta', async () => {
    let resolve!: (data: AccountResult) => void
    const pending = new Promise<AccountResult>(done => { resolve = done })
    const send = transport().mockResolvedValueOnce(result()).mockReturnValueOnce(pending)
      .mockResolvedValueOnce(result(empty, 'otro'))
    const ui = render(panel(send))
    await toggleTimeline()
    await screen.findByText('Consultando tu historial…')
    ui.rerender(panel(send, 'otro'))
    await screen.findByText('Línea de tiempo')
    expect(send.mock.calls.find(([command]) => command.type === 'progressTimeline')?.[1]?.aborted).toBe(true)
    await act(async () => resolve({ ...result(), timeline: [entry] }))
    expect(screen.queryByText(entry.title)).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Historial de progreso' })).not.toBeInTheDocument()
    expect(trainingStore.conflictedWorkouts).not.toHaveBeenCalled()
  })

  it('usa la revisión de la cuenta, registra en libras, cambia la fecha y confirma la eliminación', async () => {
    const edit = { ...day, date: '2026-05-02', measures: { waist: 74 } }
    const send = transport().mockResolvedValueOnce(result()).mockResolvedValueOnce(result(saved))
      .mockResolvedValueOnce(result({ revision: 6, records: [{ ...edit, adult: true }] }))
      .mockResolvedValueOnce(result({ revision: 7, records: [] }))
    render(panel(send))
    await screen.findByText('Aún no tienes registros.')
    expect(screen.getByText(/Bitácora privada de tu cuenta/)).toBeVisible()
    expect(screen.queryByText(/dispositivo|Mi perfil/)).not.toBeInTheDocument()
    expect(screen.getByText('Línea de tiempo')).toBeInTheDocument()
    click('Registrar peso y medidas')
    expect(screen.getByLabelText('Fecha')).toHaveValue('2026-05-02')
    fill('Fecha', day.date)
    fill('Peso (lb)', '150')
    fill('Cintura (cm)', '72')
    click('Guardar registro')
    await screen.findByText('Registro guardado.')
    await history()
    expect(screen.getByText(/Peso 150 lb/)).toHaveTextContent('Cintura 72 cm')
    click('Editar')
    fill('Fecha', edit.date)
    fill('Cintura (cm)', '74')
    click('Guardar registro')
    expect(await screen.findByText(/Cintura 74 cm/)).toBeVisible()
    click('Eliminar')
    click('Cancelar')
    expect(send).toHaveBeenCalledTimes(3)
    click('Eliminar')
    click('Confirmar eliminación')
    await screen.findByText('Registro eliminado.')
    expect(screen.getByText('Aún no tienes registros.')).toBeVisible()
    expect(send.mock.calls.map(([command]) => command)).toEqual([
      { type: 'readJournal' },
      { type: 'saveJournal', revision: 4, day },
      { type: 'saveJournal', revision: 5, day: edit, originalDate: day.date },
      { type: 'removeJournal', revision: 6, date: edit.date },
    ])
  })

  it.each(['Guardar registro', 'Confirmar eliminación'])('recarga tras un conflicto al pulsar %s sin repetir el cambio', async action => {
    const send = transport().mockResolvedValueOnce(result(saved))
      .mockRejectedValueOnce(new AccountRejection(409, 'Conflicto de prueba.'))
      .mockResolvedValueOnce(result({ revision: 8, records: [] }))
      .mockResolvedValueOnce(result({ ...saved, revision: 9 }))
    render(panel(send))
    await history()
    click(action === 'Guardar registro' ? 'Editar' : 'Eliminar')
    click(action)
    await screen.findByText('Aún no tienes registros.')
    expect(screen.getByRole('status')).toHaveTextContent(/bitácora cambió/i)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(send).toHaveBeenCalledTimes(3)
    expect(send).toHaveBeenLastCalledWith({ type: 'readJournal' }, expect.any(AbortSignal))
    click('Registrar peso y medidas')
    fill('Peso (lb)', '150')
    click('Guardar registro')
    await screen.findByText('Registro guardado.')
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'saveJournal', revision: 8 }))
  })

  it('si falla la recarga tras un conflicto solo reintenta la lectura', async () => {
    const send = transport().mockResolvedValueOnce(result(saved))
      .mockRejectedValueOnce({ status: 409 })
      .mockRejectedValueOnce(new Error('Sin conexión'))
      .mockResolvedValueOnce(result({ revision: 7, records: [] }))
    render(panel(send))
    await history()
    click('Eliminar')
    click('Confirmar eliminación')
    expect(await screen.findByRole('alert')).toHaveTextContent(/cuenta/)
    expect(screen.queryByText(/historial actualizado|Registro eliminado|150 lb/i)).not.toBeInTheDocument()
    click('Volver a intentar')
    await screen.findByText('Aún no tienes registros.')
    expect(send.mock.calls.map(([cmd]) => cmd.type)).toEqual([
      'readJournal', 'removeJournal', 'readJournal', 'readJournal',
    ])
  })

  it('evita consultar cuando el perfil del plan y el de la vista son distintos', () => {
    const send = transport()
    render(<BodyJournal profileId="ana" age={24} snapshot={result(empty, 'otro').view.snapshot} remote={send} />)
    expect(send).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Peso y medidas' })).not.toBeInTheDocument()
  })

  it.each([
    result(saved, 'otro'),
    { ...result(saved), view: { ...result().view, status: 'inactive' as const } },
    { view: result().view },
    { ...result(saved), view: { ...result().view, snapshot: undefined } },
  ])('rechaza una lectura sin bitácora o sin el perfil activo correcto y permite reintentar, caso %#', async response => {
    const send = transport().mockResolvedValueOnce(response).mockResolvedValueOnce(result())
    render(panel(send))
    expect(await screen.findByRole('alert')).toHaveTextContent(/cuenta/)
    expect(screen.queryByText(/^Historial/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Registrar peso y medidas' })).not.toBeInTheDocument()
    click('Volver a intentar')
    await screen.findByText('Aún no tienes registros.')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it.each(['Guardar registro', 'Confirmar eliminación'])('descarta la respuesta de otro perfil al pulsar %s', async action => {
    const send = transport().mockResolvedValueOnce(result(saved)).mockResolvedValueOnce(result(saved, 'otro'))
    render(panel(send))
    await history()
    click(action === 'Guardar registro' ? 'Editar' : 'Eliminar')
    click(action)
    await screen.findByRole('alert')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText(/150 lb|Registro guardado|Registro eliminado|^Historial/)).not.toBeInTheDocument()
  })

  it('usa el envío más reciente sin volver a consultar por cada actualización de la vista', async () => {
    const initial = transport().mockResolvedValue(result())
    const updated = transport().mockResolvedValue(result(saved))
    const view = render(panel(initial))
    await screen.findByText('Aún no tienes registros.')
    click('Registrar peso y medidas')
    fill('Peso (lb)', '150')
    view.rerender(panel(updated))
    expect(updated).not.toHaveBeenCalled()
    click('Guardar registro')
    await screen.findByText('Registro guardado.')
    expect(initial).toHaveBeenCalledExactlyOnceWith({ type: 'readJournal' }, expect.any(AbortSignal))
    expect(updated).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'saveJournal' }))
  })

  it('actualiza la gráfica al volver y conserva la revisión original de un editor abierto', async () => {
    const changed = { revision: 6, records: [{ ...day, measures: { waist: 74 }, adult: true }] }
    const send = transport().mockResolvedValueOnce(result(saved)).mockResolvedValueOnce(result(changed))
      .mockRejectedValueOnce(new AccountRejection(409, 'La bitácora ya cambió.')).mockResolvedValueOnce(result(changed))
    render(panel(send))
    await history()
    fireEvent.change(screen.getByLabelText('Medida de la gráfica'), { target: { value: 'waist' } })
    expect(screen.getByRole('img')).toHaveAccessibleName(/72 cm/)
    click('Editar')
    fill('Cintura (cm)', '73')
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(screen.getByRole('img')).toHaveAccessibleName(/74 cm/)
    expect(screen.getByLabelText('Cintura (cm)')).toHaveValue(73)
    click('Guardar registro')
    await screen.findByText(/La bitácora cambió/)
    expect(send.mock.calls[2][0]).toMatchObject({ type: 'saveJournal', revision: 5, day: { measures: { waist: 73 } } })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('ignora una lectura tardía después de cambiar de titular', async () => {
    let finish!: (response: AccountResult) => void
    const send = transport().mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce(result(empty, 'otro'))
    const view = render(panel(send))
    view.rerender(panel(send, 'otro'))
    await screen.findByText('Aún no tienes registros.')
    expect(send.mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => finish(result(saved)))
    expect(screen.getByText('Aún no tienes registros.')).toBeVisible()
    expect(screen.queryByText(/^Historial/)).not.toBeInTheDocument()
  })

  it('cancela la lectura que estaba en curso al guardar y conserva el registro confirmado', async () => {
    let finish!: (response: AccountResult) => void
    const updated = { revision: 6, records: [{ ...day, measures: { waist: 77 }, adult: true }] }
    const send = transport().mockResolvedValueOnce(result(saved))
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve })).mockResolvedValueOnce(result(updated))
    render(panel(send))
    await history()
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    click('Editar')
    fill('Cintura (cm)', '77')
    click('Guardar registro')
    await screen.findByText('Registro guardado.')
    expect(send.mock.calls[1][1]?.aborted).toBe(true)
    await act(async () => finish(result(saved)))
    expect(screen.getByText(/Cintura 77 cm/)).toBeVisible()
    expect(screen.queryByText(/Cintura 72 cm/)).not.toBeInTheDocument()
  })

  it('bloquea el envío duplicado y descarta el formulario y la respuesta pendiente al cambiar de perfil', async () => {
    let finish!: (response: AccountResult) => void
    const send = transport().mockResolvedValueOnce(result(saved))
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce(result(empty, 'otro'))
    const view = render(panel(send))
    await history()
    click('Editar')
    click('Guardar registro')
    expect(screen.getByRole('button', { name: 'Guardar registro' })).toBeDisabled()
    click('Guardar registro')
    expect(send).toHaveBeenCalledTimes(2)
    view.rerender(panel(send, 'otro'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await screen.findByText('Aún no tienes registros.')
    await act(async () => finish(result(saved)))
    expect(screen.queryByText(/Registro guardado|^Historial/)).not.toBeInTheDocument()
  })

  it('conserva el formulario ante errores de validación o red sin mostrar detalles de transporte', async () => {
    const send = transport().mockResolvedValueOnce(result())
      .mockRejectedValueOnce(new AccountRejection(400, 'Ingresa el peso o al menos una medida.'))
      .mockRejectedValueOnce(new Error('Detalle interno de prueba'))
      .mockResolvedValueOnce(result(saved))
    render(panel(send))
    await screen.findByText('Aún no tienes registros.')
    click('Registrar peso y medidas')
    click('Guardar registro')
    expect(await screen.findByRole('alert')).toHaveTextContent(/al menos una medida/)
    fill('Peso (lb)', '150')
    click('Guardar registro')
    expect(await screen.findByRole('alert')).toHaveTextContent(/tu cuenta/)
    expect(screen.getByLabelText('Peso (lb)')).toHaveValue(150)
    expect(screen.queryByText(/Detalle interno|dispositivo/)).not.toBeInTheDocument()
    click('Guardar registro')
    await screen.findByText('Registro guardado.')
  })

  it('mantiene las medidas de adolescentes dentro del editor privado y sin tendencias', async () => {
    const journal = { ...saved, records: [{ ...day, adult: false }] }
    const send = transport().mockResolvedValue(result(journal, 'ana', 17))
    render(panel(send, 'ana', 17))
    await history()
    expect(screen.queryByText(/150 lb|72 cm|Tendencias/)).not.toBeInTheDocument()
    click('Ver y editar')
    expect(screen.getByLabelText('Peso (lb)')).toHaveValue(150)
  })
})
