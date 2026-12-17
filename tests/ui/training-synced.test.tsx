// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Training } from '../../src/ui/Training'
import { trainingStore, startSession } from '../../src/training'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { generatePlan } from '../../src/domain/plan'
import { AccountRejection, type AccountView, type AccountResult } from '../../src/contracts/accounts'
import { example } from '../domain/example'

vi.mock('../../src/integration/audio-device', () => ({
  openDeviceMusic: () => ({ release: async () => {} }),
}))

const profile = { id: 'ana', name: 'Ana', email: 'ana@example.test' }
const active = generatePlan(profile.id, example, 1)
const snapshot = { profile, active, revision: 1, answers: example, step: 0 }
const view: AccountView = {
  ...profile, snapshot, status: 'active', role: 'member',
  family: { id: 'f', name: 'Familia', households: [{ id: 'h', name: 'Casa' }],
    members: [{ id: profile.id, name: profile.name, role: 'member', householdId: 'h' }] },
}
const { date, workout } = active.days[0]
const synced: AccountResult = { view, weeklyFeedback: [{
  profileId: profile.id, workoutId: workout!.id, scheduledDate: date, complete: true,
  activeMs: 120000, recordedReps: 8, revision: 2, endedAtMs: Date.now(),
  feedback: { difficulty: 'Adecuada' },
}] }

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount(response: () => Promise<AccountResult>, resume = false) {
  const remote = vi.fn(response).mockResolvedValueOnce({ view, weeklyFeedback: [] })
  const saved = resume ? startSession(profile.id, prepareAccountWorkout(view, date), Date.now()) : null
  vi.spyOn(trainingStore, 'read').mockResolvedValue(saved)
  vi.spyOn(trainingStore, 'finished').mockResolvedValue([])
  vi.spyOn(trainingStore, 'loadVolumes').mockResolvedValue({ music: 0, voice: 0 })
  const restore = vi.spyOn(trainingStore, 'restore').mockRejectedValue(new Error('Hasta aquí llega el doble'))
  const start = vi.spyOn(trainingStore, 'start')
  render(<Training snapshot={snapshot} account={view} remote={remote} date={date} workout={workout!} />)
  return { restore, start, remote }
}

it('el otro equipo terminó mientras esta pantalla estaba abierta', async () => {
  const { restore, start, remote } = mount(async () => synced)
  fireEvent.click(await screen.findByRole('button', { name: 'Empezar entrenamiento' }))
  expect(await screen.findByText('Completada · 8 repeticiones')).toBeVisible()
  expect(remote).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('Empezar entrenamiento')).toBeNull()
  expect(restore).not.toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
})

it('avisa si el otro teléfono tomó la reserva y reintenta con el mismo identificador', async () => {
  const { restore, remote } = mount(async () => {
    throw new AccountRejection(409, 'Ya hay una sesión de esta rutina en otro dispositivo.')
  })
  fireEvent.click(await screen.findByText('Empezar entrenamiento'))
  expect(await screen.findByText(/Ya hay una sesión/)).toBeVisible()
  expect(remote).toHaveBeenLastCalledWith({
    type: 'reserveWorkout', starting: true, scheduledDate: date, workoutId: workout!.id, revision: active.revision, device: expect.any(String),
  })
  remote.mockResolvedValueOnce(synced)
  fireEvent.click(screen.getByText('Empezar entrenamiento'))
  expect(await screen.findByText('Completada · 8 repeticiones')).toBeVisible()
  expect(remote.mock.calls[2]).toEqual(remote.mock.calls[1])
  expect(restore).not.toHaveBeenCalled()
})

it('no abre el reloj sin confirmación de reserva', async () => {
  const { restore } = mount(async () => ({ view, weeklyFeedback: [] }))
  fireEvent.click(await screen.findByText('Empezar entrenamiento'))
  expect(await screen.findByText(/El calendario cambió/)).toBeVisible()
  expect(restore).not.toHaveBeenCalled()
})

it('sin red permite consultar el estado de una sesión existente para retomarla', async () => {
  const { restore } = mount(async () => { throw new TypeError('Sin red') }, true)
  fireEvent.click(await screen.findByText('Abrir sesión'))
  await waitFor(() => expect(restore).toHaveBeenCalledTimes(1))
})

it('si no se puede verificar un inicio nuevo, permite reintentar sin abrir un segundo reloj', async () => {
  const { remote, restore } = mount(async () => { throw new TypeError('Sin red') })
  fireEvent.click(await screen.findByText('Empezar entrenamiento'))
  expect(await screen.findByText(/No pudimos verificar la rutina/)).toBeVisible()
  remote.mockResolvedValueOnce(synced)
  fireEvent.click(screen.getByText('Empezar entrenamiento'))
  expect(await screen.findByText('Completada · 8 repeticiones')).toBeVisible()
  expect(restore).not.toHaveBeenCalled()
})

it('un cambio del calendario bloquea la reapertura antes de tocar el almacenamiento', async () => {
  const { restore } = mount(async () => ({ view: { ...view, snapshot: {
    ...snapshot, active: { ...active, revision: active.revision + 1 },
  } }, weeklyFeedback: [] }), true)
  fireEvent.click(await screen.findByText('Abrir sesión'))
  expect(await screen.findByText(/El calendario cambió/)).toBeVisible()
  expect(restore).not.toHaveBeenCalled()
})
