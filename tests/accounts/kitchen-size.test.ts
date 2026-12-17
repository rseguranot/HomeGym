import { expect, it } from 'vitest'
import { parseCommand, kitchenBytes } from '../../server/commands'
import { menuDates } from '../../src/food/calendar'
import { dailyMeals } from '../../src/domain/menu'
import { example } from '../domain/example'

function month() {
  const monday = '2026-12-28'
  const period = { month: '2027-01' }
  const days = menuDates(period)
  const id = '11111111-1111-4111-8111-111111111111'
  const meals = days.flatMap((date, index) => dailyMeals(example, id + '-' + date, index))
  const share = {
    householdId: 'casa',
    monday,
    planRevision: 1,
    period,
    profileIds: [id, 'otro'],
    portions: 1,
    meals: meals.map(({ id, title }) => ({ id, title, portions: 1 })),
    shared: meals.map(({ slot }, i) => ({ slot, date: days[Math.floor(i / 5)] })),
    absences: [],
    exclusions: [],
    intolerances: [],
    professionalAvoid: [],
  }
  return { type: 'shareKitchen', share, revision: 0 }
}

it('admite 155 turnos reales y verifica los bytes del JSON con texto latino', () => {
  const command = month()
  const body = JSON.stringify(command)
  const bytes = Buffer.byteLength(body)
  expect(bytes).toBeGreaterThan(16 * 1024)
  expect(bytes).toBeGreaterThan(body.length)
  expect(parseCommand(body)).toEqual(command)
  const limit = body + ' '.repeat(kitchenBytes - bytes)
  expect(parseCommand(limit)).toEqual(command)
  expect(() => parseCommand(limit + ' ')).toThrow(expect.objectContaining({ status: 413 }))
})

it('mantiene el límite menor en la semana, en la retirada y en las consultas', () => {
  const command = month()
  for (const payload of [
    { type: 'view' },
    { type: 'kitchen' },
    { ...command, share: null },
    { ...command, share: { ...command.share, period: { days: 7, start: command.share.monday } } },
  ]) {
    expect(() => parseCommand(JSON.stringify(payload) + ' '.repeat(16384))).toThrow(
      expect.objectContaining({ status: 413 }),
    )
  }
  expect(() => parseCommand(JSON.stringify({ ...command, accountId: 'otra' }))).toThrow(
    expect.objectContaining({ status: 400 }),
  )
})
