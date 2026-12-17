// @vitest-environment node
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Answers, Plan } from '../../src/contracts'
import { planner, type DemoSnapshot, type WeekChange } from '../../src/data/planner'
import { nextWeek } from '../../src/domain/next-week'
import { trainingStore } from '../../src/training/storage'
import { planSession } from '../../src/training/plan'
import { example } from '../domain/example'

const monday = '2026-12-21'
const following = '2026-12-28'

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 16, 12))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function start(id = 'ana', answers = example) {
  const profile = await planner.open(id, id + '@example.test')
  const draft = await planner.apply(profile, { type: 'generate', answers })
  return planner.apply(draft, { type: 'accept' })
}

function change(minutes: number, weekMinutes: number): WeekChange {
  return { type: 'advanceWeek', monday, answers: { ...example, minutes }, weekMinutes }
}

function durations(plan: Plan) {
  return plan.days.flatMap(day => {
    const session = day.workout ?? day.pausedWorkout
    return session ? [session.minutes] : []
  })
}

describe('Duración reducida para una sola semana de la demo', () => {
  it.each([[15, 10], [20, 15], [30, 20], [45, 30], [60, 45]])(
    'aplica el paso de %i a %i minutos solo al plan activo', async (minutes, weekMinutes) => {
      const original = await start()
      const action = change(minutes, weekMinutes)
      const preview = nextWeek({ ...original, answers: { ...action.answers, minutes: weekMinutes } })
      const result: DemoSnapshot = await planner.apply(original, action)
      expect(result.active).toEqual(preview)
      expect(durations(result.active!)).toEqual([weekMinutes, weekMinutes, weekMinutes])
      expect(result.answers.minutes).toBe(minutes)
      expect(action.answers.minutes).toBe(minutes)
      expect(result.history).toEqual([original.active])
      expect(result.revision).toBe(original.revision + 1)
    },
  )

  it('recarga los ajustes del perfil, conserva los descansos y archiva la semana tal como se activó', async () => {
    const original = await start()
    const state = await planner.apply(original, {
      type: 'trainingBreak', from: monday, through: monday, paused: true,
    })
    const answers: Answers = { ...example, minutes: 45, days: [0, 3], time: '18:35', diet: 'Vegana' }
    const action: WeekChange = { type: 'advanceWeek', monday, answers, weekMinutes: 30 }
    const reduced = await planner.apply(state, action)
    expect(reduced.active!.days[0].pausedWorkout).toMatchObject({ minutes: 30, time: '18:35' })
    expect(reduced.active!.days[3].workout).toMatchObject({ minutes: 30, time: '18:35' })
    expect(reduced.trainingBreaks).toEqual(state.trainingBreaks)
    expect(reduced.answers).toEqual({ ...example, minutes: 45, days: [0, 3], time: '18:35', diet: 'Vegana' })
    expect(reduced).not.toHaveProperty('weekMinutes')

    vi.resetModules()
    const { planner: reopened } = await import('../../src/data/planner')
    const restored = (await reopened.restore())!
    expect(restored).toEqual(reduced)
    const preview = nextWeek(restored)
    expect(durations(preview)).toEqual([45, 45])
    const normal: DemoSnapshot = await reopened.apply(restored, {
      type: 'advanceWeek', monday: following, answers: restored.answers as Answers,
    })
    expect(normal.active).toEqual(preview)
    expect(normal.active!.days[0].workout).toMatchObject({ minutes: 45, time: '18:35' })
    expect(normal.answers).toEqual(answers)
    expect(normal.history).toEqual([state.active, reduced.active])
    expect(durations(normal.history![1])).toEqual([30, 30])
    expect(await reopened.restore()).toEqual(normal)
  })

  it('rechaza saltos, aumentos y datos inválidos sin cambiar el perfil, la revisión ni el archivo', async () => {
    const original = await start()
    for (const [minutes, weekMinutes] of [
      [10, 5], [10, 10], [20, 10], [30, 15], [45, 45], [45, 60], [60, 30],
      [25, 20], [20, 14.5], [20, 0], [20, NaN], [20, Infinity],
    ]) {
      await expect(planner.apply(original, change(minutes, weekMinutes))).rejects.toThrow(/duración/)
    }
    for (const value of ['15', null, false]) {
      const action = { ...change(20, 15), weekMinutes: value } as unknown as WeekChange
      await expect(planner.apply(original, action)).rejects.toThrow(/duración/)
    }
    expect(await planner.restore()).toEqual(original)
  })

  it('resuelve envíos simultáneos y reintentos después de un descanso sin duplicar el archivo', async () => {
    const original = await start()
    const action = change(20, 15)
    const [saved, repeated] = await Promise.all([planner.apply(original, action), planner.apply(original, action)])
    expect(repeated).toEqual(saved)
    expect(saved.revision).toBe(original.revision + 1)
    const paused: DemoSnapshot = await planner.apply(saved, {
      type: 'trainingBreak', from: monday, through: monday, paused: true,
    })
    expect(await planner.apply(original, action)).toEqual(paused)
    expect(paused.history).toEqual([original.active])
    expect(paused.active!.days[0].pausedWorkout?.minutes).toBe(15)
    expect(await planner.restore()).toEqual(paused)
  })

  it('aísla la reducción y el archivo al cambiar de perfil', async () => {
    const ana = await start()
    const saved = await planner.apply(ana, change(30, 20))
    const juan = await start('juan', { ...example, minutes: 10 })
    await expect(planner.apply(ana, change(30, 20))).rejects.toThrow(/sesión/)
    const normal: DemoSnapshot = await planner.apply(juan, {
      type: 'advanceWeek', monday, answers: { ...example, minutes: 10 },
    })
    expect(durations(normal.active!)).toEqual([10, 10, 10])
    expect(normal.history).toEqual([juan.active])
    expect(await planner.open('ana', 'ana@example.test')).toEqual(saved)
    expect(await planner.open('juan', 'juan@example.test')).toEqual(normal)
  })
})

describe('Descansos con sesiones locales', () => {
  const action = { type: 'trainingBreak', from: '2026-12-14', through: '2026-12-18', paused: true } as const

  it('lee la semana guardada aunque la copia visible omita la rutina iniciada y no pausa otros días', async () => {
    const state = await start()
    const workout = state.active!.days[2].workout!
    const session = await trainingStore.start('ana', planSession(workout, example), Date.now())
    const stale = structuredClone(state)
    delete stale.active!.days[2].workout
    await expect(planner.apply(stale, action)).rejects.toThrow(/16.*ya tiene actividad/)
    expect(await planner.restore()).toEqual(state)
    expect(await trainingStore.read('ana', workout.id)).toEqual(session)
    const updated = await planner.apply(state, { ...action, through: '2026-12-15' })
    expect(updated.active!.days[0].pausedWorkout).toEqual(state.active!.days[0].workout)
    expect(updated.active!.days[2]).toEqual(state.active!.days[2])
    const restored = await planner.apply(updated, { ...action, paused: false })
    expect(restored.active).toEqual(state.active)
  })

  it('si no se puede comprobar la actividad conserva la agenda y permite reintentar', async () => {
    const state = await start()
    vi.spyOn(trainingStore, 'read').mockRejectedValueOnce(new Error('Lectura interrumpida'))
    await expect(planner.apply(state, action)).rejects.toThrow()
    expect(await planner.restore()).toEqual(state)
    const updated = await planner.apply(state, action)
    expect(durations(updated.active!)).toEqual(durations(state.active!))
    expect(updated.active!.days.filter(d => d.pausedWorkout)).toHaveLength(3)
  })

  it('rechaza una pestaña ocupada sin poner la operación en espera', async () => {
    const state = await start()
    const request = vi.fn((_name, _options, cb) => cb(null))
    vi.stubGlobal('navigator', { locks: { request } })
    await expect(planner.apply(state, action)).rejects.toThrow(/entrenamiento abierto/)
    expect(request).toHaveBeenCalledWith('homegym-workout', { ifAvailable: true }, expect.any(Function))
    expect(await planner.restore()).toEqual(state)
  })
})

it('conserva el ritmo elegido al reactivar un día, sin cambiar el menú ni el ritmo de la semana posterior', async () => {
  const original = await start()
  const paused = await planner.apply(original, { type: 'trainingBreak', from: monday, through: monday, paused: true })
  const answers = { ...example, minutes: 20 }
  const usual = nextWeek({ ...paused, answers })
  const action: WeekChange = { type: 'advanceWeek', monday, answers, weekGentle: true }
  for (const invalid of [{ ...action, weekMinutes: 15 }, { ...action, weekGentle: false }]) {
    await expect(planner.apply(paused, invalid as WeekChange)).rejects.toThrow(/ajuste/)
  }
  expect(await planner.restore()).toEqual(paused)
  const week = await planner.apply(paused, action)
  expect(week.active).toEqual(nextWeek({ ...paused, answers }, true))
  expect(week.active!.days.map(day => day.meals)).toEqual(usual.days.map(day => day.meals))
  expect(week.active!.days[0].pausedWorkout).toEqual({ ...usual.days[0].pausedWorkout, gentle: true })
  expect(await planner.apply(paused, action)).toEqual(week)
  const restored = await planner.apply(week, { type: 'trainingBreak', from: monday, through: monday, paused: false })
  const workout = restored.active!.days[0].workout!
  expect(workout.gentle).toBe(true)
  const session = planSession(workout, answers)
  expect(session.blocks.find(block => block.kind === 'rest')?.durationMs).toBe(36_000)
  expect(session.durationMs).toBe(20 * 60_000)
  expect(restored.answers).toEqual(answers)
  expect(nextWeek(restored).days[0].workout).not.toHaveProperty('gentle')
})
