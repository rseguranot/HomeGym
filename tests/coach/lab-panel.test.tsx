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
  send.mockResolvedValueOnce(owner)
  render(<LabCoach />)
  fireEvent.click(await screen.findByText('Presupuesto del coach'))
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
  expect(send).toHaveBeenCalledTimes(1)
  fireEvent.change(global, { target: { value: '500' } })
  fireEvent.change(family, { target: { value: '400' } })
  send.mockResolvedValueOnce({
    ...basic, available: false,
    budget: { period: '2026-12', global: balance(500, 400, 80), family: balance(400, 400, 100) },
  })
  fireEvent.click(save)
  await screen.findByText('Límites guardados.')
  expect(send.mock.calls[1][0]).toEqual({
    type: 'setBudget', period: '2026-12', expectedGlobal: 2000, expectedFamily: 1000, global: 500, family: 400,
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
  send.mockResolvedValueOnce(owner)
  fireEvent.click(screen.getByRole('button', { name: 'Actualizar presupuesto' }))
  expect(await screen.findByLabelText('Pregunta sobre tu plan')).toBeEnabled()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Límite familiar (microdólares)')).toHaveValue(1000)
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
  new AccountRejection(409, 'El presupuesto cambió.')])('oculta los importes al perder autorización o vigencia, caso %#', async error => {
  const { save } = await openBudget()
  send.mockRejectedValueOnce(error)
  fireEvent.click(save)
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(error.message))
  expect(screen.queryByText('Presupuesto del coach')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Actualizar' })).toBeEnabled()
})
