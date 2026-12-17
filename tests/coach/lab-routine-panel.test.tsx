// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { CoachResult } from '../../src/contracts/coach'
import { sendLabCoach } from '../../src/data/accountClient'
import { planSession, startSession, trainingStore } from '../../src/training'
import { LabCoach } from '../../src/ui/LabCoach'
import { example } from '../domain/example'

vi.mock('../../src/data/accountClient', () => ({
  Expired: class extends Error {},
  sendLabCoach: vi.fn(),
}))

vi.mock('../../src/training/storage', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/training/storage')>()
  return { ...actual, trainingStore: { ...actual.trainingStore, read: vi.fn() } }
})

const send = vi.mocked(sendLabCoach)
const read = vi.mocked(trainingStore.read)
const basic: CoachResult = { memory: { entries: [], revision: 0 }, available: true }
const text = 'Quiero piernas 15 minutos sin equipo'
const context = { profileId: 'ana', date: '2027-01-07', revision: 4, workoutId: 'ana-2027-01-07-w' }
const offer: NonNullable<CoachResult['routine']> = {
  date: context.date,
  revision: context.revision,
  workoutId: context.workoutId,
  options: { focus: 'piernas', minutes: 15, equipment: ['Sin equipo'] },
}
const reviewName = 'Revisar en Entrenamiento'

afterEach(() => {
  cleanup()
  send.mockReset()
  read.mockReset()
})

async function openPanel(saved: Awaited<ReturnType<typeof trainingStore.read>> = null) {
  send.mockImplementation(async command => {
    if (command.type === 'status') return basic
    if (command.type === 'previewRoutine') return { ...basic, routine: offer, reply: 'Enfoque en piernas' }
    throw new Error('Comando inesperado en la propuesta de rutina.')
  })
  read.mockResolvedValue(saved)
  const review = vi.fn()
  render(<LabCoach routine={{ ...context, review }} />)
  const question = await screen.findByLabelText('Pregunta sobre tu plan')
  const edit = (value: string) => fireEvent.change(question, { target: { value } })
  async function consult() {
    edit(text)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Consultar' }))
    })
  }
  return { consult, edit, review }
}

it('consulta la sesión local y prepara la rutina del día seleccionado sin enviar ask', async () => {
  const { consult, review } = await openPanel()
  await consult()

  expect(read).toHaveBeenCalledWith(context.profileId, context.workoutId)
  expect(send.mock.calls.map(([command]) => command)).toEqual([
    { type: 'status' },
    { type: 'previewRoutine', text, date: context.date, revision: context.revision },
  ])
  expect(screen.getByText('Enfoque en piernas')).toBeVisible()
  expect(review).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: reviewName }))
  expect(review).toHaveBeenCalledExactlyOnceWith(offer.options)
})

it('bloquea la propuesta cuando ya existe una sesión local para esa rutina', async () => {
  const workout = { id: context.workoutId, title: 'Fuerza', time: '07:30', minutes: 20, exercises: ['Media sentadilla'] }
  const saved = startSession(context.profileId, planSession(workout, example), Date.parse(context.date + 'T12:00:00Z'))
  const { consult, review } = await openPanel(saved)
  await consult()

  expect(read).toHaveBeenCalledExactlyOnceWith(context.profileId, context.workoutId)
  expect(screen.getByText(/Ya empezaste esta sesión/)).toBeVisible()
  expect(screen.queryByRole('button', { name: reviewName })).not.toBeInTheDocument()
  expect(review).not.toHaveBeenCalled()
})

it('retira la opción de revisar al editar la consulta después de recibir la propuesta', async () => {
  const { consult, edit, review } = await openPanel()
  await consult()
  expect(screen.getByRole('button', { name: reviewName })).toBeEnabled()

  edit('Quiero abdomen 15 minutos sin equipo')
  expect(screen.queryByRole('button', { name: reviewName })).not.toBeInTheDocument()
  expect(screen.queryByText('Enfoque en piernas')).not.toBeInTheDocument()
  expect(send.mock.calls).toHaveLength(2)
  expect(review).not.toHaveBeenCalled()
})
