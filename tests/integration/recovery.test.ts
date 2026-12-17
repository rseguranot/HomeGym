// @vitest-environment node
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { planner } from '../../src/data/planner'
import { recovery } from '../../src/domain/recovery'
import { trainingStore } from '../../src/training/storage'
import { prepareWorkout } from '../../src/integration/prepare'
import { planReminders } from '../../src/reminders'
import { example } from '../domain/example'

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 15, 6))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function setup() {
  const profile = await planner.open('ana', 'ana@example.test')
  const draft = await planner.apply(profile, { type: 'generate', answers: { ...example, days: [0] } })
  const state = await planner.apply(draft, { type: 'accept' })
  const offer = recovery(state, state.active!.monday, new Date())!
  expect(offer.to).toBe('2026-12-15')
  return { state, offer }
}

it('mantiene el id para reproducir la sesión en el único día confirmado después de recargar', async () => {
  const { state, offer } = await setup()
  const next = await planner.apply(state, offer)
  expect(await planner.apply(state, offer)).toEqual(next)
  const saved = (await planner.restore())!
  expect(saved.active?.revision).toBe(state.active?.revision)
  expect(saved.active?.days.map(d => d.meals)).toEqual(state.active?.days.map(d => d.meals))
  expect(prepareWorkout(saved, 'ana', offer.to).workoutId).toBe(offer.workoutId)
  expect(() => prepareWorkout(saved, 'ana', offer.from)).toThrow()
  expect(saved.answers.days).toEqual([0])
  const reminders = planReminders({ snapshot: saved, enabled: true, now: { date: offer.to, time: '06:00' } })
  expect(reminders).toMatchObject([{ date: offer.to, time: '07:15', kind: 'workout' }])
})

it('rechaza confirmar después de que otra pestaña haya iniciado el entrenamiento', async () => {
  const { state, offer } = await setup()
  const plan = prepareWorkout(state, 'ana', offer.from)
  await trainingStore.start('ana', plan, Date.now())
  await expect(planner.apply(state, offer)).rejects.toThrow(/actividad/)
  expect(await planner.restore()).toEqual(state)
})

it('rechaza confirmar con un reproductor abierto o al cambiar de cuenta', async () => {
  const { state, offer } = await setup()
  vi.stubGlobal('navigator', { locks: { request: (name: string, _: unknown, callback: (lock: null) => void) => {
    expect(name).toBe('homegym-workout')
    return callback(null)
  } } })
  await expect(planner.apply(state, offer)).rejects.toThrow(/entrenamiento abierto/)
  vi.stubGlobal('navigator', {})
  const other = await planner.open('juan', 'juan@example.test')
  await expect(planner.apply(state, offer)).rejects.toThrow(/sesión cambió/)
  expect(await planner.restore()).toEqual(other)
})
