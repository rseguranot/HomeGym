// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AccountRejection } from '../../src/contracts/accounts'
import type { CoachResult, LabBalance } from '../../src/contracts/coach'
import { Expired, sendLabCoach } from '../../src/data/accountClient'
import { LabCoach } from '../../src/ui/LabCoach'

vi.mock('../../src/data/accountClient', () => ({
  Expired: class extends Error {},
  sendLabCoach: vi.fn(),
}))

const send = vi.mocked(sendLabCoach)
const basic: CoachResult = { memory: { entries: [], revision: 0 }, available: true }
const balance = (limit: number, spent: number, threshold: LabBalance['threshold'] = null) =>
  ({ limit, spent, held: 0, available: Math.max(0, limit - spent), threshold })
const owner: CoachResult = {
  ...basic,
  budget: { period: '2026-12', global: balance(2000, 400), family: balance(1000, 400) },
}

const portfolio: CoachResult = {
  ...owner,
  budgetFamilyId: 'robles',
  budgetFamilies: [
    { id: 'robles', name: 'Robles', balance: owner.budget!.family },
    { id: 'ceibas', name: 'Ceibas', balance: { ...balance(1000, 200), held: 100, available: 700 } },
    { id: 'palmas', name: 'Palmas', balance: balance(800, 100) },
  ],
}

afterEach(() => {
  cleanup()
  send.mockReset()
})

it('retira la respuesta anterior y su lectura si la nueva consulta falla', async () => {
  send.mockResolvedValueOnce(basic).mockResolvedValueOnce({ ...basic, reply: 'Cintura registrada' })
    .mockRejectedValueOnce(new Error('Sin conexión'))
  render(<LabCoach />)
  const question = await screen.findByLabelText(/Pregunta sobre tu plan/)
  function consult(text: string) {
    fireEvent.change(question, { target: { value: text } })
    fireEvent.click(screen.getByRole('button', { name: 'Consultar' }))
  }
  consult('¿Cómo va mi cintura?')
  expect(await screen.findByText('Cintura registrada')).toBeVisible()
  consult('¿Cómo va mi peso?')
  expect(await screen.findByText('Sin conexión')).toBeVisible()
  expect(screen.queryByText('Cintura registrada')).toBeNull()
  expect(screen.queryByText('Escuchar respuesta')).toBeNull()
})

async function openBudget() {
  send.mockResolvedValueOnce(owner).mockResolvedValueOnce(portfolio)
  render(<LabCoach />)
  fireEvent.click(await screen.findByText('Presupuesto del coach'))
  await screen.findByText('Familia que editas')
  expect(send.mock.calls[1][0]).toEqual({ type: 'budgetStatus' })
  return {
    global: screen.getByLabelText('Límite general (microdólares)'),
    family: screen.getByLabelText('Límite familiar (microdólares)'),
    save: screen.getByRole('button', { name: 'Guardar límites' }),
  }
}

it('edita ambos límites, muestra los avisos aun con el panel cerrado y permite reanudar', async () => {
  const { family, global, save } = await openBudget()
  expect(global).toHaveValue(2000)
  expect(family).toHaveValue(1000)
  expect(screen.getByText(/400 de 1000 usados/)).toHaveTextContent('600 disponibles')
  fireEvent.change(family, { target: { value: '450' } })
  fireEvent.click(save)
  expect(send).toHaveBeenCalledTimes(2)
  fireEvent.change(global, { target: { value: '500' } })
  fireEvent.change(family, { target: { value: '400' } })
  send.mockResolvedValueOnce({
    ...portfolio, available: false,
    budgetFamilies: [{ id: 'robles', name: 'Robles', balance: balance(400, 400, 100) }],
    budget: { period: '2026-12', global: balance(500, 400, 80), family: balance(400, 400, 100) },
  })
  fireEvent.click(save)
  await screen.findByText('Límites guardados.')
  expect(send.mock.calls[2][0]).toEqual({
    type: 'setBudget', familyId: 'robles', period: '2026-12', expectedGlobal: 2000, expectedFamily: 1000, global: 500, family: 400,
  })
  fireEvent.click(screen.getByText('Presupuesto del coach'))
  const alert = screen.getByRole('alert')
  expect(alert).toBeVisible()
  expect(alert).toHaveTextContent('80 % del límite general')
  expect(alert).toHaveTextContent('100 % del límite familiar')
  expect(screen.queryByLabelText('Pregunta sobre tu plan')).not.toBeInTheDocument()
  expect(screen.getByText(/Tu plan sigue disponible/)).toBeVisible()
  expect(screen.getByText('Memoria privada (0)')).toBeVisible()
  fireEvent.click(screen.getByText('Presupuesto del coach'))
  send.mockResolvedValueOnce(portfolio)
  fireEvent.click(screen.getByRole('button', { name: 'Actualizar presupuesto' }))
  expect(await screen.findByLabelText('Pregunta sobre tu plan')).toBeEnabled()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Límite familiar (microdólares)')).toHaveValue(1000)
})

it('muestra los saldos y evita arrastrar el límite de otra familia al cambiar la selección', async () => {
  const { family, global, save } = await openBudget()
  const limit = () => screen.getByLabelText('Límite familiar (microdólares)')
  fireEvent.change(global, { target: { value: '2300' } })
  fireEvent.change(family, { target: { value: '900' } })
  fireEvent.click(screen.getByRole('radio', { name: /Ceibas.*700 disponibles.*100 reservados/ }))
  expect(limit()).toHaveValue(1000)
  expect(global).toHaveValue(2300)
  fireEvent.click(screen.getByRole('radio', { name: /Palmas/ }))
  expect(limit()).toHaveValue(800)
  fireEvent.change(limit(), { target: { value: '500' } })
  send.mockResolvedValueOnce({
    ...portfolio, budgetFamilyId: 'palmas',
    budget: { period: '2026-12', global: balance(2300, 400), family: balance(500, 100) },
    budgetFamilies: [...portfolio.budgetFamilies!.slice(0, 2),
      { id: 'palmas', name: 'Palmas', balance: balance(500, 100) }],
  })
  fireEvent.click(save)
  await screen.findByText('Límites guardados.')
  expect(send.mock.calls[2][0]).toEqual({
    type: 'setBudget', period: '2026-12', familyId: 'palmas', expectedGlobal: 2000, expectedFamily: 800,
    global: 2300, family: 500,
  })
  expect(screen.getByRole('radio', { name: /Palmas.*400 disponibles/ })).toBeChecked()
  expect(limit()).toHaveValue(500)
  send.mockRejectedValueOnce(new AccountRejection(404, 'Ya no existe.'))
  fireEvent.click(screen.getByRole('button', { name: 'Actualizar presupuesto' }))
  await screen.findByText('Ya no existe.')
  expect(send.mock.calls[3][0]).toEqual({ type: 'budgetStatus', familyId: 'palmas' })
  expect(screen.queryByText('Palmas')).toBeNull()
})

const updated: CoachResult = {
  ...portfolio, budgetFamilyId: 'palmas',
  budget: { period: '2026-12', global: balance(2200, 400), family: balance(500, 100) },
  budgetFamilies: [...portfolio.budgetFamilies!.slice(0, 2),
    { id: 'palmas', name: 'Palmas', balance: balance(500, 100) }],
}

async function editPalmas() {
  const { global, save } = await openBudget()
  fireEvent.click(screen.getByRole('radio', { name: /Palmas/ }))
  fireEvent.change(global, { target: { value: '2200' } })
  fireEvent.change(screen.getByLabelText('Límite familiar (microdólares)'), { target: { value: '500' } })
  send.mockRejectedValueOnce(new DOMException('Tiempo agotado', 'TimeoutError'))
  return save
}

it('confirma ambos límites tras vencer la espera sin repetir la escritura', async () => {
  const save = await editPalmas()
  send.mockResolvedValueOnce(updated)
  fireEvent.click(save)
  await screen.findByText('Límites guardados.')
  expect(send.mock.calls.slice(2).map(([cmd]) => cmd)).toEqual([
    expect.objectContaining({ type: 'setBudget', familyId: 'palmas', global: 2200, family: 500 }),
    { type: 'budgetStatus', familyId: 'palmas' },
  ])
  expect(screen.getByRole('radio', { name: /Palmas.*400 disponibles/ })).toBeChecked()
  expect(screen.getByLabelText('Límite general (microdólares)')).toHaveValue(2200)
})

it.each([
  { ...updated, budget: { ...updated.budget!, period: '2027-01' } },
  { ...updated, budget: { ...updated.budget!, global: balance(2300, 400) } },
  { ...updated, budget: { ...updated.budget!, family: balance(800, 100) } },
  { ...updated, budgetFamilies: portfolio.budgetFamilies },
  { ...updated, budgetFamilyId: 'ceibas' },
  basic,
])('si cambia el presupuesto o la familia, descarta las cifras sin confirmar, caso %#', async current => {
  const save = await editPalmas()
  send.mockResolvedValueOnce(current)
  fireEvent.click(save)
  expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos confirmar los límites')
  expect(screen.queryByText('Límites guardados.')).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(send).toHaveBeenCalledTimes(4)
})

it('si también falla la comprobación, Actualizar vuelve a consultar sin reenviar importes', async () => {
  const save = await editPalmas()
  send.mockRejectedValueOnce(new TypeError('Sin conexión')).mockResolvedValueOnce(owner)
  fireEvent.click(save)
  expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos confirmar los límites')
  expect(screen.queryByRole('radio')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
  await screen.findByText('Presupuesto del coach')
  expect(send.mock.calls.slice(2).map(([cmd]) => cmd.type)).toEqual(['setBudget', 'budgetStatus', 'status'])
  expect(screen.queryByText('Límites guardados.')).toBeNull()
})

it('al perder acceso durante la comprobación, retira los saldos y la pregunta privada', async () => {
  const save = await editPalmas()
  fireEvent.change(screen.getByLabelText('Pregunta sobre tu plan'), { target: { value: '¿Qué me toca hoy?' } })
  send.mockRejectedValueOnce(new AccountRejection(403, 'Acceso denegado.')).mockResolvedValueOnce(basic)
  fireEvent.click(save)
  expect(await screen.findByRole('alert')).toHaveTextContent('Acceso denegado.')
  expect(screen.queryByRole('radio')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
  expect(await screen.findByLabelText('Pregunta sobre tu plan')).toHaveValue('')
  expect(screen.queryByText('Presupuesto del coach')).toBeNull()
})

it('cerrar el coach durante el envío cancela la comprobación del presupuesto', async () => {
  const save = await editPalmas()
  fireEvent.click(save)
  cleanup()
  await Promise.resolve()
  expect(send.mock.calls[2][1].aborted).toBe(true)
  expect(send).toHaveBeenCalledTimes(3)
})

it('sin el permiso del servidor no ofrece controles ni saldos y renueva el ID tras una denegación', async () => {
  send.mockResolvedValueOnce(basic)
    .mockRejectedValueOnce(new AccountRejection(429, 'Se agotó el saldo de prueba.'))
    .mockResolvedValueOnce({ ...basic, available: false })
    .mockResolvedValueOnce(basic)
    .mockResolvedValueOnce({ ...basic, reply: 'Respuesta simulada.' })
  render(<LabCoach />)
  const input = await screen.findByLabelText('Pregunta sobre tu plan')
  expect(screen.queryByText('Presupuesto del coach')).not.toBeInTheDocument()
  expect(screen.queryByLabelText(/Límite/)).not.toBeInTheDocument()
  fireEvent.change(input, { target: { value: '¿Qué toca hoy?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Consultar' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Actualizar disponibilidad' }))
  expect(await screen.findByLabelText('Pregunta sobre tu plan')).toHaveValue('¿Qué toca hoy?')
  fireEvent.click(screen.getByRole('button', { name: 'Consultar' }))
  expect(await screen.findByText('Respuesta simulada.')).toBeVisible()
  const asks = send.mock.calls.map(([command]) => command).filter(command => command.type === 'ask')
  expect(asks).toHaveLength(2)
  expect(asks[0].id).not.toBe(asks[1].id)
})

it.each([new Expired('Vuelve a entrar.'), new AccountRejection(403, 'Acceso denegado.'),
  new AccountRejection(404, 'La familia ya no existe.'), new AccountRejection(409, 'El presupuesto cambió.')])('oculta los importes al perder autorización o vigencia, caso %#', async error => {
  const { save } = await openBudget()
  send.mockRejectedValueOnce(error)
  fireEvent.click(save)
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(error.message))
  expect(send).toHaveBeenCalledTimes(3)
  expect(screen.queryByText('Presupuesto del coach')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Actualizar' })).toBeEnabled()
})
