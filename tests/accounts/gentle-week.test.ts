import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import { generatePlan } from '../../src/domain/plan'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const first = '2026-12-28'
const monday = '2027-01-04'
const following = '2027-01-11'
const answers = { ...example, days: [0, 3, 5], time: '18:35', minutes: 45, diet: 'Vegana', focusAreas: ['Glúteos'] }
const pause = { type: 'trainingBreak', from: monday, through: monday, paused: true } as const

async function setup() {
  const store = memoryStore()
  async function send(body: unknown, date = monday) {
    const now = Date.parse(date + 'T12:00:00-04:00')
    const cmd = parseCommand(JSON.stringify(body))
    return store.run(tx => execute(tx, { identity: owner, ownerSub: owner.sub, allowTeens: false, now }, cmd))
  }

  await send({ type: 'createFamily', name: 'Ceibas', household: 'Casa' }, first)
  const draft = await send({
    type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo', action: { type: 'generate', answers },
  }, first)
  const accepted = await send({
    type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
  }, first)
  const { view } = await send({ type: 'planner', revision: accepted.view.snapshot!.revision, action: pause }, first)
  const initial = view.snapshot!
  const command = { type: 'advanceWeek', revision: initial.revision, monday, answers, weekGentle: true } as const
  return { send, initial, command }
}

describe('Semana suave de la cuenta', () => {
  it('conserva el horario, la duración, las comidas y las preferencias, y archiva el ajuste por una sola semana', async () => {
    const { send, initial, command } = await setup()
    const gentle = (await send(command)).view.snapshot!
    expect(gentle.revision).toBe(initial.revision + 1)
    expect(gentle.profile).toEqual(initial.profile)
    expect(gentle.answers).toEqual(answers)
    expect(gentle.trainingBreaks).toEqual(initial.trainingBreaks)
    expect(gentle.active!.monday).toBe(monday)
    const { days } = gentle.active!
    const regular = generatePlan(initial.profile.id, answers, gentle.revision, new Date(monday + 'T12:00:00'))
    expect(days.map(day => day.meals)).toEqual(regular.days.map(day => day.meals))
    expect(days.flatMap(day => day.meals)).toHaveLength(35)
    expect(days[0].workout).toBeUndefined()
    expect(days[0].pausedWorkout).toMatchObject({ gentle: true, time: '18:35', minutes: 45 })
    expect(days.map(day => day.workout ? day.date : undefined).filter(Boolean)).toEqual(['2027-01-07', '2027-01-09'])
    for (const index of [3, 5]) expect(days[index].workout).toMatchObject({ gentle: true, time: '18:35', minutes: 45 })

    const next = (await send({
      type: 'advanceWeek', revision: gentle.revision, monday: following, answers,
    }, following)).view.snapshot!
    expect(next.answers).toEqual(answers)
    expect(next.active!.monday).toBe(following)
    for (const index of answers.days) {
      const workout = next.active!.days[index].workout
      expect(workout).toMatchObject({ time: '18:35', minutes: 45 })
      expect(workout).not.toHaveProperty('gentle')
    }
    const { exported } = await send({ type: 'export' }, following)
    expect(exported).toHaveProperty('snapshot', next)
    expect(exported).toHaveProperty('weeks', [initial, gentle])
  })

  it('permite reintentos sin duplicar el archivo ni deshacer una reactivación posterior', async () => {
    const { send, initial, command } = await setup()
    const gentle = (await send(command)).view.snapshot!
    expect((await send(command)).view.snapshot).toEqual(gentle)
    const resumed = (await send({
      type: 'planner', revision: gentle.revision, action: { ...pause, paused: false },
    })).view.snapshot!
    expect(resumed.active!.days[0].workout).toEqual(gentle.active!.days[0].pausedWorkout)
    expect(resumed.active!.days[0].workout?.gentle).toBe(true)
    expect((await send(command)).view.snapshot).toEqual(resumed)
    expect((await send({ type: 'export' })).exported).toHaveProperty('weeks', [initial])
  })

  it.each([
    { weekGentle: false },
    { weekGentle: true, weekMinutes: 30 },
  ])('rechaza %o sin modificar la cuenta ni su archivo', async changes => {
    const { send, command } = await setup()
    const before = (await send({ type: 'export' })).exported
    await expect(send({ ...command, ...changes })).rejects.toMatchObject({ status: 400 })
    expect((await send({ type: 'export' })).exported).toEqual(before)
  })
})
