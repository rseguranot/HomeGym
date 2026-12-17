import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { kitchenCommands } from '../../server/kitchen-schema'
import type { Snapshot } from '../../src/contracts'
import { transition } from '../../src/domain/actions'
import { notifyMembershipChange } from '../../src/integration/account-scope'
import { loadFood, type FoodSource, type FoodState, type ReadyFood } from '../../src/integration/food'
import { kitchenShare, type KitchenChoices } from '../../src/integration/kitchen'
import { example } from '../domain/example'

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  const local = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const monday = '2026-12-28'
const sunday = '2027-01-03'
const next = '2027-01-04'
const dinner = { date: monday, slot: 'Cena' }
const lunch = { date: sunday, slot: 'Almuerzo' }
const choices: KitchenChoices = { profileIds: ['p2', 'p1'], shared: [dinner], absences: [lunch] }

function account() {
  const profile = { id: 'p1', name: 'Eva', email: 'eva@example.test' }
  const initial: Snapshot = { profile, revision: 0, step: 0, answers: {} }
  const draft = transition(initial, 0, {
    type: 'generate', answers: { ...example, allergies: ['Nueces'] },
  }, new Date(2026, 11, 31, 12))
  const snapshot = transition(draft, draft.revision, { type: 'accept' })
  return {
    mode: 'account',
    restrictions: { intolerances: ['leche'], professionalAvoid: ['trucha'] },
    view: {
      status: 'active', role: 'member', name: profile.name, email: profile.email, snapshot,
      family: {
        id: 'familia', name: 'Grupo ficticio', households: [{ id: 'casa', name: 'Casa' }],
        members: [
          { id: profile.id, name: profile.name, householdId: 'casa', role: 'member' },
          { id: 'p2', name: 'Luz', householdId: 'casa', role: 'admin' },
          { id: 'p3', name: 'Teo', householdId: 'casa', role: 'member' },
        ],
      },
    },
  } satisfies FoodSource
}

function ready(state: FoodState) {
  if (state.status !== 'ready') throw new Error('Falta confirmar las porciones.')
  return state
}

async function start(source: FoodSource = account()) {
  const food = await loadFood(source)
  return ready(await food.change({ type: 'portions', portions: 1.25 }))
}

describe('Propuesta explícita de cocina para la semana aceptada', () => {
  it('solo prepara los campos del contrato, sin consultar el diario, la despensa, IndexedDB ni la red', async () => {
    let food = await start()
    const rule = { kind: 'ingredient', name: 'pollo', from: monday, duration: 'week' } as const
    const extra = { ...rule, note: 'privado' }
    food = ready(await food.change({ type: 'exclude', rule: extra }))
    const breakfast = food.day(monday).planned[0]
    const review = food.review({
      ...food.draft(breakfast.id), source: 'photo', title: 'Plato privado',
      ingredientsVerified: true, estimatedKcal: 210,
    })
    food = ready(await food.confirm(review, true))
    food = ready(await food.saveStock({
      householdId: 'casa', pantry: [{ ingredient: 'arroz', quantity: 300, unit: 'g' }],
    }))
    expect(food.diary.entries).toHaveLength(1)
    const expected = food.plan.menu.days.flatMap(day =>
      food.day(day.date).planned.map(({ id, title, portions }) => ({ id, title, portions })))
    const selected = {
      profileIds: ['p2', 'p1'], shared: [{ ...dinner, photo: 'privada' }],
      absences: [{ ...lunch, profileId: 'p3' }], diary: food.diary,
    }
    const original = structuredClone(selected)
    const open = vi.spyOn(indexedDB, 'open')
    const send = vi.fn()
    vi.stubGlobal('fetch', send)
    Object.defineProperties(food, {
      diary: { get() { throw new Error('Diario privado') } },
      inventory: { get() { throw new Error('Despensa privada') } },
    })
    const result = kitchenShare(food, selected)
    expect(result).toStrictEqual({
      householdId: 'casa', monday, planRevision: food.plan.agenda.revision, portions: 1.25,
      meals: expected, ...choices, exclusions: [rule], intolerances: ['leche'], professionalAvoid: ['trucha'],
    })
    expect(result.meals).toHaveLength(35)
    expect(result.planRevision).not.toBe(account().view.snapshot.revision)
    const command = { type: 'shareKitchen', revision: 0, share: result }
    expect(kitchenCommands[0].parse(command)).toEqual(command)
    expect(JSON.stringify(result)).not.toMatch(/privad|photo|ingredients|allergies|diary|example\.test|p3/i)
    result.profileIds.push('otro')
    result.absences[0].slot = 'Cena'
    result.intolerances.length = 0
    expect(selected).toEqual(original)
    expect(kitchenShare(food, selected).intolerances).toEqual(['leche'])
    expect(open).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('conserva los 35 identificadores, cambios y porciones aunque el mes oculte parte de la semana', async () => {
    const source = account()
    let food = await start(source)
    const ids = source.view.snapshot.active!.days.flatMap(day => day.meals.map(meal => meal.id))
    const first = food.day(monday).planned[0]
    const last = food.day(sunday).planned[4]
    food = ready(await food.change({ type: 'replace', mealId: first.id, title: 'Arepa con palta' }))
    food = ready(await food.change({ type: 'portion', mealId: first.id, portions: 0.75 }))
    food = ready(await food.change({ type: 'portion', mealId: last.id, portions: 1.5 }))
    const expected = kitchenShare(food, choices)
    expect(expected.meals.map(meal => meal.id)).toEqual(ids)
    expect(expected.meals[0]).toEqual({ id: first.id, title: 'Arepa con palta', portions: 0.75 })
    expect(expected.meals[34]).toEqual({ id: last.id, title: last.title, portions: 1.5 })
    food = ready(await food.change({ type: 'period', period: { start: monday, days: 14 } }))
    const later = food.day(next).planned[0].id
    food = ready(await food.change({ type: 'portion', mealId: later, portions: 3 }))
    expect(kitchenShare(food, choices)).toEqual(expected)
    for (const month of ['2026-12', '2027-01']) {
      await food.change({ type: 'period', period: { month } })
      food = ready(await loadFood(source))
      expect(() => food.day(month === '2026-12' ? sunday : monday)).toThrow()
      expect(kitchenShare(food, choices)).toEqual(expected)
    }
  })

  it('omite las pausas vencidas y los descartes futuros y conserva los que afectan a la semana', async () => {
    let food = await start()
    const permanent = { kind: 'ingredient', name: 'tomate', from: '2026-12-27', duration: 'permanent' } as const
    const pause = { kind: 'dish', name: 'Chía con mango', from: sunday, duration: 'week' } as const
    food = ready(await food.change({ type: 'period', period: { month: '2026-12' } }))
    food = ready(await food.change({ type: 'exclude', rule: { ...pause, from: '2026-12-27' } }))
    food = ready(await food.change({ type: 'exclude', rule: permanent }))
    food = ready(await food.change({ type: 'period', period: { month: '2027-01' } }))
    food = ready(await food.change({ type: 'exclude', rule: pause }))
    food = ready(await food.change({ type: 'exclude', rule: { ...permanent, from: next, name: 'arroz' } }))
    expect(kitchenShare(food, choices).exclusions).toEqual([permanent, pause])
    expect(food.plan.exclusions).toHaveLength(4)
  })

  it('no elige turnos automáticamente y admite una ausencia en un turno compartido', async () => {
    const food = await start()
    const group = { profileIds: ['p1', 'p3'], shared: [], absences: [] }
    expect(kitchenShare(food, group)).toMatchObject(group)
    const away = { ...choices, absences: [dinner] }
    expect(kitchenShare(food, away)).toMatchObject(away)
  })

  it('respeta la precisión del contrato y normaliza nombres del catálogo sin cambiar el plan', async () => {
    const food = await start()
    const rule = { kind: 'ingredient', name: '  mai\u0301z ', from: monday, duration: 'week' } as const
    const edited = ready(await food.change({ type: 'exclude', rule }))
    const mealId = edited.day(sunday).planned[0].id
    const changed = ready(await edited.change({ type: 'portion', mealId, portions: 0.125 }))
    const share = kitchenShare(changed, choices)
    expect(share.meals.find(item => item.id === mealId)?.portions).toBe(0.125)
    expect(share.exclusions[0].name).toBe('maíz')
    expect(changed.plan.exclusions[0].name).toBe(rule.name)
    expect(kitchenCommands[0].safeParse({ type: 'shareKitchen', revision: 0, share }).success).toBe(true)
    const fraction = ready(await changed.change({ type: 'portion', mealId, portions: 0.1255 }))
    expect(() => kitchenShare(fraction, choices)).toThrow(/porciones/)
    const oversized = ready(await fraction.change({ type: 'portions', portions: 101 }))
    expect(() => kitchenShare(oversized, choices)).toThrow(/porciones/)
  })
})

describe('Validación local de cocina', () => {
  it('impide preparar el envío en la demo, sin confirmar porciones o tras cambiar de hogar', async () => {
    const source = account()
    const demo = await start({ mode: 'demo', snapshot: source.view.snapshot })
    expect(() => kitchenShare(demo, choices)).toThrow(/cuenta/)
    const review = await loadFood(source)
    expect(() => kitchenShare(review as ReadyFood, choices)).toThrow(/porciones/)
    const food = await start(source)
    notifyMembershipChange('p1')
    expect(() => kitchenShare(food, choices)).toThrow(/cambió/)
  })

  it('rechaza participantes repetidos, vacíos, grupos sin titular o fuera del límite familiar', async () => {
    const food = await start()
    for (const profileIds of [
      [], ['p1'], ['p2', 'p3'], ['p1', 'p1'], ['p1', ''], ['p1', ' p2'], ['p1', 'correo@example.test'],
      ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    ]) {
      expect(() => kitchenShare(food, { ...choices, profileIds })).toThrow(/titular/)
    }
  })

  it.each(['shared', 'absences'] as const)('valida %s contra la semana aceptada, no la quincena', async field => {
    const initial = await start()
    const food = ready(await initial.change({ type: 'period', period: { start: monday, days: 14 } }))
    for (const invalid of [
      undefined, [dinner, { ...dinner }], [{ ...dinner, date: next }], [{ ...dinner, slot: 'Otro' }],
    ]) {
      expect(() => kitchenShare(food, { ...choices, [field]: invalid })).toThrow(/turno/)
    }
  })

  it('rechaza planes cruzados, turnos omitidos y platos o porciones inválidos', async () => {
    const food = await start()
    const { plan } = food
    const other = { ...plan, profile: { ...plan.profile, id: 'p2' } }
    const moved = { ...plan, menu: { ...plan.menu, householdId: 'otra' } }
    for (const invalid of [other, moved]) {
      expect(() => kitchenShare({ ...food, plan: invalid }, choices)).toThrow(/hogar/)
    }
    const incomplete = () => food.acceptedWeek().slice(1)
    expect(() => kitchenShare({ ...food, acceptedWeek: incomplete }, choices)).toThrow(/semana/)
    for (const patch of [{ id: 'ajeno' }, { slot: 'Cena' }, { title: 'Texto libre' }, { portions: NaN }, { portions: 0 }]) {
      const week = food.acceptedWeek()
      Object.assign(week[0].meals[0], patch)
      expect(() => kitchenShare({ ...food, acceptedWeek: () => week }, choices)).toThrow(/platos/)
    }
  })

  it('conserva los IDs importados y detecta identificadores de E1 de otro titular o día', async () => {
    const source = account()
    const meal = source.view.snapshot.active!.days[0].meals[0]
    meal.id = 'turno-externo'
    expect(kitchenShare(await start(source), choices).meals[0].id).toBe(meal.id)
    for (const id of ['p2-' + monday + '-m0', 'p1-' + next + '-m0']) {
      meal.id = id
      const mixed = ready(await loadFood(source))
      expect(() => kitchenShare(mixed, choices)).toThrow(/platos/)
    }
  })
})
