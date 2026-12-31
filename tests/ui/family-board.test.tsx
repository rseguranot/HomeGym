// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AccountCommand, AccountResult, AccountView } from '../../src/contracts/accounts'
import { familyBoard, react, type ProgressData, type Reaction } from '../../src/progress'
import { FamilyBoard } from '../../src/ui/accounts/FamilyBoard'
import { Modal } from '../../src/ui/Shared'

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
afterEach(cleanup)

function account(id = 'ana', familyId = 'demo'): AccountView {
  const name = id === 'ana' ? 'Ana' : 'Luis'
  const email = id + '@example.test'
  return {
    status: 'active', name, email, role: 'member',
    snapshot: { profile: { id, name, email }, answers: {}, revision: 1, step: 0 },
    family: {
      id: familyId, name: 'Familia de prueba',
      households: [{ id: 'casa', name: 'Casa' }],
      members: [
        { id: 'ana', name: 'Ana', householdId: 'casa', role: 'member' },
        { id: 'luis', name: 'Luis', householdId: 'casa', role: 'member' },
      ],
    },
  }
}

const date = '2026-12-15'
const target = { familyId: 'demo', profileId: 'luis' }
const data: ProgressData = {
  sessions: [{ ...target, date, workoutId: 'demo-1', title: 'Fuerza y postura', activeMs: 1_200_000, complete: true }],
  medals: [{ ...target, date: '2026-12-13', category: 'consistency' }],
  entries: [{ ...target, date, kind: 'weight', value: 183.75, unit: 'lb' }],
}

function response(view = account(), source = data) {
  const board = familyBoard(view, source, date, [{ ...target, age: 27, adultSince: '2026-12-01' }])
  return { view, board }
}

function mount(view = account()) {
  const send = vi.fn<(command: AccountCommand) => Promise<AccountResult>>()
  const app = render(<FamilyBoard view={view} send={send} />)
  return { send, show: (next: AccountView) => app.rerender(<FamilyBoard view={next} send={send} />) }
}

const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const open = () => click('Ver actividad familiar')
const session = /^Fuerza y postura/

function expand(title: RegExp) {
  const summary = screen.getByText(title, { selector: 'summary' })
  fireEvent.click(summary)
  return within(summary.closest('details')!)
}

describe('Actividad familiar de cuentas', () => {
  it('separa la variación desde el lunes de la variación desde el inicio y evita signos duplicados', async () => {
    const { send } = mount()
    send.mockResolvedValue(response(account(), { ...data, entries: [
      { ...target, date: '2026-12-07', kind: 'weight', value: 180, unit: 'lb' },
      { ...target, date: '2026-12-14', kind: 'weight', value: 185, unit: 'lb' },
      ...data.entries!,
    ] }))
    open()
    const luis = await screen.findByRole('region', { name: 'Luis' })
    expect(luis).toHaveTextContent('Esta semanaBajó 1.25 lb')
    expect(luis).toHaveTextContent('Desde el inicioSubió 3.75 lb')
  })

  it('consulta solo al abrir y muestra sesiones, medallas, líderes y solo el peso autorizado', async () => {
    const { send } = mount()
    const result = response()
    expect(result.board.members[1].weight?.current).toMatchObject({ value: 183.75 })
    send.mockResolvedValue(result)
    expect(send).not.toHaveBeenCalled()
    button('Ver actividad familiar').focus()
    open()
    await screen.findByText(session)
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'familyBoard' })
    const modal = screen.getByRole('dialog', { name: 'Actividad familiar' })
    expect(modal).toHaveTextContent('Sin sesiones esta semana.')
    expect(modal).toHaveTextContent('1 sesión · 20 min')
    expect(modal).toHaveTextContent('Más sesiones de la semana')
    expect(modal).toHaveTextContent('Medalla · Constancia')
    expect(modal).not.toHaveTextContent(/example\.test/i)
    expect(screen.getByRole('region', { name: 'Ana' })).not.toHaveTextContent(/peso|\blb\b|Sin registro/i)
    const luis = within(screen.getByRole('region', { name: 'Luis' }))
    expect(luis.getByText('Casa')).toBeVisible()
    expect(luis.getAllByText('183.75 lb')).toHaveLength(2)
    expect(luis.getAllByText('Sin registro')).toHaveLength(2)
    click('Cerrar')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(button('Ver actividad familiar')).toHaveFocus()
  })

  it('envía únicamente el destino y el ánimo elegido en cada sesión o medalla', async () => {
    const { send } = mount()
    const view = account()
    const reactions: Reaction[] = []
    const member = response().board.members[1]
    send.mockImplementation(async command => {
      if (command.type === 'support') reactions.push(react(view, data, date, command.targetId, command.support))
      return response(view, { ...data, reactions })
    })
    open()
    await screen.findByText(session)
    const training = expand(session)
    fireEvent.click(training.getByRole('button', { name: 'Aplausos' }))
    await training.findByText('Ana · Aplausos')
    expect(screen.getByRole('status')).toHaveTextContent('Reacción enviada.')
    expect(send).toHaveBeenLastCalledWith({
      type: 'support', targetId: member.sessions[0].targetId, support: '👏',
    })
    expect(training.getByRole('button', { name: 'Aplausos' })).toBeDisabled()
    const medal = expand(/^Medalla · Constancia/)
    expect(medal.getByRole('button', { name: 'Aplausos' })).toBeEnabled()
    fireEvent.click(medal.getByRole('button', { name: '¡Buen trabajo!' }))
    await medal.findByText('Ana · ¡Buen trabajo!')
    expect(send).toHaveBeenLastCalledWith({
      type: 'support', targetId: member.medals[0].targetId, support: '¡Buen trabajo!',
    })
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('oculta el tablón al retomar y confirma la actividad vigente con una sola lectura', async () => {
    const { send } = mount()
    let reply!: (value: AccountResult) => void
    send.mockResolvedValueOnce(response()).mockReturnValueOnce(new Promise(done => { reply = done }))
    open()
    await screen.findByText(session)
    act(() => {
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('pageshow'))
    })
    expect(screen.getByRole('status')).toHaveTextContent('Actualizando la actividad familiar')
    expect(screen.queryByText(session)).not.toBeInTheDocument()
    expect(send.mock.calls).toEqual([[{ type: 'familyBoard' }], [{ type: 'familyBoard' }]])
    await act(async () => { reply(response(account(), {})) })
    expect(await screen.findByRole('heading', { name: 'Luis' })).toBeVisible()
    expect(screen.queryByText(session)).not.toBeInTheDocument()
  })

  it('revalida el tablón tras una reacción pendiente sin volver a enviarla', async () => {
    const { send } = mount()
    const targetId = response().board.members[1].sessions[0].targetId
    const actual = response(account(), { ...data, reactions: [react(account(), data, date, targetId, '👏')] })
    let reject!: (error: Error) => void
    send.mockResolvedValueOnce(response()).mockReturnValueOnce(new Promise((_, fail) => { reject = fail }))
      .mockResolvedValueOnce(actual)
    open()
    await screen.findByText(session)
    fireEvent.click(expand(session).getByRole('button', { name: 'Aplausos' }))
    fireEvent(window, new Event('online'))
    expect(screen.queryByText(session)).not.toBeInTheDocument()
    expect(send).toHaveBeenCalledTimes(2)
    await act(async () => { reject(new Error('Respuesta perdida')) })
    await screen.findByText(/Reacciones \(1\)/)
    expect(send.mock.calls).toEqual([
      [{ type: 'familyBoard' }], [{ type: 'support', targetId, support: '👏' }], [{ type: 'familyBoard' }],
    ])
  })

  it('permite actualizar tras un fallo sin revelar errores del transporte ni confirmar apoyos fallidos', async () => {
    const { send } = mount()
    send.mockRejectedValueOnce(new Error('detalle privado')).mockResolvedValueOnce(response())
      .mockRejectedValueOnce(new Error('detalle privado')).mockRejectedValueOnce(new Error('lectura fallida'))
      .mockResolvedValueOnce(response(account(), {}))
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent(/consultar la actividad/)
    expect(screen.queryByText(/detalle privado/)).not.toBeInTheDocument()
    click('Actualizar')
    await screen.findByText(session)
    fireEvent.click(expand(session).getByRole('button', { name: 'Corazón' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/confirmar tu reacción/)
    expect(screen.queryByText(/detalle privado|Reacción enviada/)).not.toBeInTheDocument()
    expect(send.mock.calls.map(([command]) => command.type)).toEqual(['familyBoard', 'familyBoard', 'support', 'familyBoard'])
    click('Actualizar')
    await screen.findByRole('heading', { name: 'Luis' })
    expect(screen.queryByText(session)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('no confirma la reacción de otro perfil como propia tras perder la respuesta', async () => {
    const { send } = mount()
    const targetId = response().board.members[1].sessions[0].targetId
    const other = react(account('luis'), data, date, targetId, '👏')
    send.mockResolvedValueOnce(response()).mockRejectedValueOnce(new Error('Respuesta perdida'))
      .mockResolvedValueOnce(response(account(), {
        ...data, reactions: [other],
      }))
    open()
    await screen.findByText(session)
    const training = expand(session)
    fireEvent.click(training.getByRole('button', { name: 'Aplausos' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/confirmar tu reacción/)
    const summary = screen.getByText(session, { selector: 'summary' })
    const details = summary.closest('details')!
    if (!details.open) fireEvent.click(summary)
    expect(within(details).getByText('Luis · Aplausos')).toBeVisible()
    expect(send.mock.calls.map(([command]) => command.type)).toEqual(['familyBoard', 'support', 'familyBoard'])
    expect(screen.queryByText('Reacción enviada.')).not.toBeInTheDocument()
  })

  it('al cancelar el tablón mantiene abierto el diálogo de Mi perfil', async () => {
    const close = vi.fn()
    render(<Modal title="Mi perfil" close={close}>
      <FamilyBoard view={account()} send={async () => response()} />
    </Modal>)
    open()
    await screen.findByText(session)
    const modal = screen.getByRole('dialog', { name: 'Actividad familiar' })
    fireEvent(modal, new Event('cancel', { cancelable: true }))
    expect(modal).not.toBeInTheDocument()
    expect(close).not.toHaveBeenCalled()
  })

  it.each(['cerrar', 'cambiar de perfil', 'cambiar de familia'])('ignora respuestas pendientes al %s', async action => {
    const { send, show } = mount()
    let resolve!: (value: AccountResult) => void
    const next = action === 'cambiar de perfil' ? account('luis')
      : action === 'cambiar de familia' ? account('ana', 'otra') : account()
    send.mockReturnValueOnce(new Promise(done => { resolve = done }))
      .mockResolvedValueOnce(response(next, {}))
    open()
    expect(button('Actualizar')).toBeDisabled()
    if (action === 'cerrar') click('Cerrar')
    else show(next)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    open()
    await screen.findByRole('heading', { name: 'Luis' })
    await act(async () => { resolve(response()) })
    expect(screen.queryByText(session)).not.toBeInTheDocument()
    expect(screen.queryByText(/Medalla · Constancia/)).not.toBeInTheDocument()
    expect(button('Actualizar')).toBeEnabled()
  })

  it('rechaza resultados de otra cuenta, de otro grupo, sin tablón o con integrantes ajenos', async () => {
    const { send } = mount()
    const foreign = response()
    foreign.board.members[1].id = 'otro'
    send.mockResolvedValueOnce(response(account('luis')))
      .mockResolvedValueOnce(response(account('ana', 'otra')))
      .mockResolvedValueOnce({ view: account() })
      .mockResolvedValueOnce(foreign)
    for (let i = 0; i < 4; i++) {
      open()
      expect(await screen.findByRole('alert')).toHaveTextContent(/esta cuenta/)
      expect(screen.queryByRole('heading', { name: 'Luis' })).not.toBeInTheDocument()
      click('Cerrar')
    }
  })

  it('oculta la actividad al cambiar los integrantes o perder acceso al grupo', async () => {
    const { send, show } = mount()
    send.mockResolvedValue(response())
    open()
    await screen.findByText(session)
    const changed = account()
    changed.family!.members.pop()
    show(changed)
    expect(screen.queryByText(session)).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Cambió tu familia')
    show({ ...changed, status: 'inactive' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    show({ ...changed, snapshot: undefined })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(send).toHaveBeenCalledOnce()
  })
})
