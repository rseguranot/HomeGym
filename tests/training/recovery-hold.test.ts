// @vitest-environment node
import { expect, it, vi } from 'vitest'
import {
  planSession, playback, trainingStore, voiceCommand, type Session, type SessionEvent,
} from '../../src/training'
import './device'

it.each([
  { exercise: 'Plancha de rodillas', rate: 1, startMs: 60_000 },
  { exercise: 'Plancha frontal', rate: 0.75, startMs: 70_000 },
])('conserva la pausa por molestia en $exercise al cerrar y reabrir sin red', async ({ exercise, rate, startMs }) => {
  const profileId = 'perfil-prueba'
  const plan = planSession({
    id: 'mixta', title: 'Sesión de prueba', time: '08:00', minutes: 3,
    exercises: ['Abdominal corto', exercise, 'Media sentadilla'],
  }, {
    gender: 'Femenino', goal: 'Ganar fuerza', location: 'Casa',
    equipment: ['Sin equipo'], limitations: ['Sin restricciones'],
  })
  let store = trainingStore
  const step = (event: SessionEvent) => store.step(profileId, plan.workoutId, event)
  const say = (atMs: number, phrase: string) => step({
    type: 'command', atMs, id: String(atMs), source: 'voice', command: voiceCommand(phrase)!,
  })
  const expectPaused = (session: Session) => {
    expect(session).toMatchObject({
      mode: { type: 'paused', reason: 'discomfort' }, blockIndex: 2,
      activeMs: startMs + 7_000, positionMs: 7_000, rate,
      sets: [{ blockIndex: 0, coached: 10, corrected: 8 }],
    })
    expect(playback(session)).toMatchObject({
      kind: 'hold', exercise, running: false, remainingMs: 23_000, rate: 1, set: null,
    })
  }

  await store.start(profileId, plan, 0)
  if (rate < 1) await say(0, 'Más despacio')
  await say(startMs - 20_000, 'Hice ocho')
  expectPaused((await say(startMs + 7_000, 'Tengo una molestia')).session)
  expectPaused((await say(startMs + 9_000, 'Más despacio')).session)
  expectPaused((await step({ type: 'close', atMs: startMs + 15_000 })).session)

  // Simular una nueva carga de la app conservando únicamente la base local.
  const fetch = vi.fn().mockRejectedValue(new Error('Sin red'))
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('navigator', { onLine: false })
  vi.resetModules()
  store = (await import('../../src/training')).trainingStore
  expectPaused((await store.restore(profileId, plan.workoutId, 300_000))!)
  expectPaused((await say(320_000, 'Más despacio')).session)
  const waiting = await step({ type: 'tick', atMs: 400_000 })
  expectPaused(waiting.session)
  expect(waiting.counts).toEqual([])

  await say(410_000, 'Continuar')
  const last = await step({ type: 'tick', atMs: 432_999 })
  expect(playback(last.session)).toMatchObject({ kind: 'hold', remainingMs: 1, running: true })
  const rest = await step({ type: 'tick', atMs: 433_000 })
  expect(playback(rest.session)).toMatchObject({ kind: 'rest', remainingMs: 30_000, set: null })
  expect(rest.session.activeMs).toBe(startMs + 30_000)
  expect([...last.counts, ...rest.counts]).toEqual([])
  const next = await step({ type: 'tick', atMs: 463_000 })
  expect(playback(next.session)).toMatchObject({ kind: 'work', rate, set: { coached: 0 } })
  expect(next.session.sets).toMatchObject([{ blockIndex: 0, corrected: 8 }, { blockIndex: 4 }])
  expect(fetch).not.toHaveBeenCalled()
})
