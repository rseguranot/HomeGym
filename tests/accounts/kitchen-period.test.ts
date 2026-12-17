import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { Denied } from '../../server/port'
import { memoryStore } from '../../server/store'
import type { AccountCommand } from '../../src/contracts/accounts'
import type { KitchenCommand, KitchenShare, KitchenTurn } from '../../src/contracts/kitchen'
import { recipeAmounts, type Amount, type MenuPeriod } from '../../src/food'
import { loadFood, type FoodState, type ReadyFood } from '../../src/integration/food'
import { kitchenShare } from '../../src/integration/kitchen'
import { example } from '../domain/example'

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('localStorage', { getItem: () => null })
})
afterEach(() => vi.unstubAllGlobals())

// La misma semana aceptada toca febrero bisiesto y marzo. Los turnos de prueba
// quedan fuera de esa semana y tienen un homónimo siete días antes o después.
const monday = '2028-02-28'
const fortnight = { start: monday, days: 14 } as const
const february = { month: '2028-02' }
const march = { month: '2028-03' }
const periods = [
  { period: fortnight, days: 14, first: monday, last: '2028-03-12', target: '2028-03-12',
    repeat: '2028-03-05', weeks: [monday, '2028-03-06'] },
  { period: february, days: 29, first: '2028-02-01', last: '2028-02-29', target: '2028-02-22',
    repeat: '2028-02-29', weeks: ['2028-01-31', '2028-02-07', '2028-02-14', '2028-02-21', monday] },
  { period: march, days: 31, first: '2028-03-01', last: '2028-03-31', target: '2028-03-31',
    repeat: '2028-03-24', weeks: [monday, '2028-03-06', '2028-03-13', '2028-03-20', '2028-03-27'] },
]

function ready(food: FoodState): ReadyFood {
  if (food.status !== 'ready') throw new Error('El menú necesita revisión.')
  return food
}

async function setup() {
  const store = memoryStore()
  const call = async (name: string, command: AccountCommand) => {
    const cmd = parseCommand(JSON.stringify(command))
    return store.run(tx => execute(tx, {
      identity: { sub: name, name, email: name + '@example.test' },
      ownerSub: 'ana', allowTeens: false, now: Date.UTC(2028, 1, 29, 12),
    }, cmd))
  }
  const request = async (name: string, command: KitchenCommand) => {
    const { kitchen } = await call(name, command)
    if (!kitchen) throw new Error('Falta la respuesta de cocina.')
    return kitchen
  }
  const publish = (name: string, share: KitchenShare, revision = 0) =>
    request(name, { type: 'shareKitchen', share, revision })
  const read = (name: string, stock: { pantry?: Amount[]; purchased?: Amount[] } = {}) =>
    request(name, { type: 'kitchen', ...stock })
  await call('ana', { type: 'createFamily', name: 'Robles', household: 'Norte' })
  const invite = await call('ana', { type: 'invite', role: 'member', email: 'juan@example.test' })
  await call('juan', { type: 'acceptInvite', token: invite.invitationToken!, age: example.age })
  async function start(name: string, portions: number) {
    const { view } = await call(name, {
      type: 'planner', revision: 0, timeZone: 'America/La_Paz', action: { type: 'generate', answers: example },
    })
    const accepted = await call(name, {
      type: 'planner', revision: view.snapshot!.revision, action: { type: 'accept' },
    })
    const initial = await loadFood({ mode: 'account', view: accepted.view })
    return ready(await initial.change({ type: 'portions', portions }))
  }
  const [ana, juan] = await Promise.all([start('ana', 1), start('juan', 1.5)])
  const ids = [ana.plan.profile.id, juan.plan.profile.id]
  function propose(food: ReadyFood, shared: KitchenTurn[] = [], absences: KitchenTurn[] = []) {
    const choices = { period: food.plan.period, profileIds: ids, shared, absences }
    return kitchenShare(food, choices)
  }
  return { call, read, publish, propose, ana, juan, ids }
}

async function show(food: ReadyFood, period: MenuPeriod) {
  return ready(await food.change({ type: 'period', period }))
}

async function adjust(food: ReadyFood, date: string, title: string, portions: number) {
  const mealId = food.day(date).planned[4].id
  const replaced = ready(await food.change({ type: 'replace', mealId, title }))
  return ready(await replaced.change({ type: 'portion', mealId, portions }))
}

describe('Cocina compartida desde el período visible', () => {
  it.each(periods)('combina $days días sin repetir el turno ni la ausencia en otras semanas', async ({
    period, days, first, last, target, repeat, weeks,
  }) => {
    const { ana, juan, propose, publish, read, call } = await setup()
    const visible = await show(ana, period)
    const title = visible.alternatives(visible.day(target).planned[4].id)[0].title
    const a = await adjust(visible, target, title, 1.25)
    const b = await adjust(await show(juan, period), target, title, 0.75)
    const shared = [{ date: target, slot: 'Cena' }]
    const absent = [{ date: target, slot: 'Desayuno' }]
    const left = propose(a, shared)
    const right = propose(b, shared, absent)
    expect(left.period).toEqual(period)
    expect(left.meals).toHaveLength(5 * days)
    expect(left.meals).toEqual(a.plan.menu.days.flatMap(day =>
      a.day(day.date).planned.map(({ id, title, portions }) => ({ id, title, portions }))))
    expect(await publish('ana', left)).toEqual({ revision: 1, share: left })
    expect((await read('ana')).combined).toBeUndefined()
    expect(await publish('juan', right)).toEqual({ revision: 1, share: right })
    const own = (await read('ana')).combined!
    const other = (await read('juan')).combined!
    expect(own.period).toEqual(period)
    expect(own.monday).toBe(monday)
    expect(own.personal).toHaveLength(days)
    expect(own.personal[0].date).toBe(first)
    expect(own.personal.at(-1)!.date).toBe(last)
    expect(own.personal.flatMap(day => day.meals).map(meal => meal.id)).toEqual(left.meals.map(meal => meal.id))
    expect(other.personal.flatMap(day => day.meals)).toHaveLength(5 * days - 1)
    const dinner = a.day(target).planned[4]
    expect(own.cooking).toEqual([{
      date: target, slot: 'Cena', title, cooking: 'shared', portions: 2, ingredients: recipeAmounts(dinner, 2),
    }])
    expect(other.cooking).toEqual(own.cooking)
    const here = own.personal.find(day => day.date === target)!.meals
    const there = other.personal.find(day => day.date === target)!.meals
    expect(here[4]).toMatchObject({ title, portions: 1.25, cooking: 'shared' })
    expect(there.map(meal => meal.slot)).not.toContain('Desayuno')
    expect(there.at(-1)).toMatchObject({ title, portions: 0.75, cooking: 'shared' })
    const sameWeekday = other.personal.find(day => day.date === repeat)!.meals
    expect(sameWeekday[0].slot).toBe('Desayuno')
    expect(sameWeekday[4]).toMatchObject({ cooking: 'individual', portions: 1.5 })
    expect(own.shopping.freshWeeks.map(week => week.monday)).toEqual(weeks)
    expect(other.shopping).toEqual(own.shopping)

    // Ambos eligieron el mismo plato. La compra conjunta equivale a las dos
    // listas individuales menos el único desayuno al que Juan no asistió.
    const totals = new Map<string, number>()
    for (const line of [...a.purchases.general, ...b.purchases.general]) {
      totals.set(line.ingredient, (totals.get(line.ingredient) ?? 0) + line.quantity)
    }
    const breakfast = b.day(target).planned[0]
    for (const line of recipeAmounts(breakfast, breakfast.portions)) {
      totals.set(line.ingredient, totals.get(line.ingredient)! - line.quantity)
    }
    const expected = new Map([...totals].filter(([, amount]) => amount > 0))
    expect(new Map(own.shopping.general.map(item => [item.ingredient, item.quantity]))).toEqual(expected)
    expect(await publish('juan', structuredClone(right))).toEqual({ revision: 1, share: right })
    expect((await read('ana')).combined).toEqual(own)
    expect((await call('ana', { type: 'view' })).view.snapshot!.active!.days).toHaveLength(7)
  })

  it('no combina períodos distintos aunque coincidan la semana aceptada y la cena solicitada', async () => {
    const { ana, juan, propose, publish, read } = await setup()
    const turn = [{ date: '2028-03-10', slot: 'Cena' }]
    const left = propose(await show(ana, fortnight), turn)
    const visible = await show(juan, march)
    const right = propose(visible, turn)
    await Promise.all([publish('ana', left), publish('juan', right)])
    expect(await read('ana')).toEqual({ revision: 1, share: left })
    expect(await read('juan')).toEqual({ revision: 1, share: right })

    const aligned = propose(await show(visible, fortnight), turn)
    expect(await publish('juan', aligned, 1)).toEqual({ revision: 2, share: aligned })
    const result = (await read('ana')).combined!
    expect(result.personal).toHaveLength(14)
    expect(result.cooking).toMatchObject(turn)
    await expect(publish('juan', right, 0)).rejects.toMatchObject({ status: 409 })
    expect((await read('juan')).combined!.shopping).toEqual(result.shopping)
  })

  it('la elección explícita exige el menú visible y omitirla conserva la autorización semanal', async () => {
    const { ana, juan, ids, propose, publish, read } = await setup()
    const visible = await show(ana, march)
    const choices = { profileIds: ids, shared: [], absences: [] }
    for (const period of [february, fortnight, { start: monday, days: 7 } as const]) {
      expect(() => kitchenShare(visible, { ...choices, period })).toThrow(/visible|período/)
    }
    const implicit = kitchenShare(visible, choices)
    expect(implicit).not.toHaveProperty('period')
    expect(implicit.meals).toHaveLength(35)
    expect(implicit.meals[0].id).toBe(ana.day(monday).planned[0].id)
    const explicit = propose(juan)
    await publish('ana', implicit)
    await publish('juan', explicit)
    const result = (await read('ana')).combined!
    expect(result.personal).toHaveLength(7)
    expect(result.personal[0].date).toBe(monday)
    expect(result.personal.at(-1)!.date).toBe('2028-03-05')
  })

  it('descuenta una vez la despensa y lo comprado al pasar de una semana de frescos a otra', async () => {
    const { ana, juan, propose, publish, read } = await setup()
    const a = await show(ana, march)
    const b = await show(juan, march)
    await Promise.all([publish('ana', propose(a)), publish('juan', propose(b))])
    const before = (await read('ana')).combined!.shopping
    const tomato = { ingredient: 'tomate', unit: 'g' as const }
    const line = (items: typeof before.general) => items.find(item => item.ingredient === tomato.ingredient)!
    const first = line(before.freshWeeks[0].items).quantity
    const stock = { pantry: [{ ...tomato, quantity: first - 10 }], purchased: [{ ...tomato, quantity: 25 }] }
    const result = (await read('ana', stock)).combined!.shopping
    const weekly = result.freshWeeks.map(week => line(week.items))
    expect(weekly.map(item => item.covered)).toEqual([first, 15, 0, 0, 0])
    const total = line(before.general).quantity
    expect(line(result.general)).toMatchObject({ quantity: total, covered: first + 15, toBuy: total - first - 15 })
    expect(weekly.reduce((sum, item) => sum + item.toBuy, 0)).toBe(total - first - 15)
    expect(result.leftovers).toEqual([])
    expect((await read('ana', stock)).combined!.shopping).toEqual(result)
    expect((await read('juan')).combined!.shopping).toEqual(before)
    const excess = (await read('ana', { pantry: [{ ...tomato, quantity: total + 4 }] })).combined!.shopping
    expect(line(excess.general).toBuy).toBe(0)
    expect(excess.leftovers).toEqual([{ ...tomato, quantity: 4 }])
  })
})

describe('Privacidad y validación del período de compra', () => {
  it('con los 155 turnos comparte cantidades y preparaciones sin publicar el diario ni la despensa', async () => {
    const { ana, juan, propose, publish, read } = await setup()
    const a = await show(ana, march)
    let b = await show(juan, march)
    const day = '2028-03-31'
    const draft = b.draft(b.day(day).planned[0].id)
    const review = b.review({
      ...draft, source: 'photo', title: 'Comentario privado del registro', ingredientsVerified: true,
      estimatedKcal: 173,
    })
    b = ready(await b.confirm(review, true))
    b = ready(await b.saveStock({
      householdId: b.plan.profile.householdId, pantry: [{ ingredient: 'arroz', quantity: 333, unit: 'g' }],
    }))
    const shared = a.plan.menu.days.flatMap(({ date, dishes }) => dishes.map(({ slot }) => ({ date, slot })))
    const left = propose(a, shared)
    const right = propose(b, shared)
    expect(shared).toHaveLength(155)
    const bytes = Buffer.byteLength(JSON.stringify({ type: 'shareKitchen', revision: 0, share: right }))
    expect(bytes).toBeGreaterThan(16 * 1024)
    expect(bytes).toBeLessThanOrEqual(64 * 1024)
    expect(JSON.stringify(right)).not.toMatch(/diary|estimatedKcal|pantry|privado|photo|purchased/)
    await publish('ana', left)
    await publish('juan', right)
    const combined = (await read('ana')).combined!
    expect(combined.cooking).toHaveLength(155)
    expect(combined.shopping.general.every(item => item.covered === 0)).toBe(true)
    const json = JSON.stringify(combined)
    expect(json).not.toContain(b.plan.profile.id)
    expect(json).not.toMatch(/@|privado|estimatedKcal|profileIds|householdId|exclusions|intolerances|professionalAvoid/)
    expect((await read('juan')).combined!.shopping).toEqual(combined.shopping)
    expect(b.diary.entries).toHaveLength(1)
  })

  it('rechaza IDs ajenos incluso si el remitente presenta el menú completo de otro comensal', async () => {
    const { ana, juan, propose, publish, read } = await setup()
    const a = propose(await show(ana, february))
    const b = propose(await show(juan, february))
    await publish('ana', a)
    const foreign = structuredClone(a)
    foreign.meals[0].id = b.meals[0].id
    const opaque = structuredClone(a)
    opaque.meals[0].id = 'turno-que-no-figura-en-la-semana-aceptada'
    for (const invalid of [
      foreign, opaque, b, { ...a, meals: a.meals.slice(0, -1) },
      { ...a, shared: [{ date: '2028-03-01', slot: 'Cena' }] },
      { ...a, absences: [{ date: '2028-01-31', slot: 'Desayuno' }] },
    ]) {
      await expect(publish('ana', invalid, 1)).rejects.toBeInstanceOf(Denied)
    }
    expect(await read('ana')).toEqual({ revision: 1, share: a })
    expect(await read('juan')).toEqual({ revision: 0, share: null })
  })
})
