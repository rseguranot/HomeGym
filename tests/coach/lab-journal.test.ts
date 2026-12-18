import { buildFoodPlan, type FoodChange } from '../../src/integration/food-plan'
import { weeklyFood } from '../../src/integration/food-week'
import { dishAlternatives, recipeAmounts, shoppingList } from '../../src/food'
import { recipeGuide } from '../../src/food/recipes'
import { menuRows } from '../../src/integration/menu-rows'
import { shoppingAnswer } from '../../src/coach/shopping-answer'
import { describe, expect, it } from 'vitest'
import { labCoach, labExecute, labOwner } from '../../server/lab-coach'
import type { Access } from '../../server/port'
import { memoryStore } from '../../server/store'
import type { AccountCommand } from '../../src/contracts/accounts'
import { labBudgetStep, type CoachCommand, type CoachResult } from '../../src/contracts/coach'
import { labProfiles } from '../../src/contracts/lab'
import type { JournalDay } from '../../src/progress/journal'
import { example } from '../domain/example'

const owner: Access = {
  identity: labOwner, ownerSub: labOwner.sub, allowTeens: true, now: Date.UTC(2026, 11, 14, 15),
}
const member: Access = { ...owner, identity: labProfiles[1] }
const day: JournalDay = {
  date: '2026-12-14', weight: { value: 160, unit: 'lb' },
  measures: { waist: 82, arms: 31, legs: 54, chest: 96, abdomen: 87 },
}
const weight = '¿Cómo va mi peso?'

async function setup(memberAge = 25) {
  const store = memoryStore()
  const send = (actor: Access, command: AccountCommand) => store.run(tx => labExecute(tx, actor, command))
  const coach = (actor: Access, command: CoachCommand) => labCoach(store, actor, JSON.stringify(command), () => true)
  const ask = (actor: Access, id: string, text: string) => coach(actor, { type: 'ask', id, text })
  async function activate(actor: Access, age: number) {
    const draft = await send(actor, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: { ...example, age } },
    })
    await send(actor, { type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' } })
  }
  await send(owner, { type: 'createFamily', name: 'Ceibas', household: 'Casa' })
  const invite = await send(owner, { type: 'invite', role: 'member', email: member.identity.email })
  await send(member, { type: 'acceptInvite', token: invite.invitationToken!, age: memberAge })
  await activate(owner, example.age)
  await activate(member, memberAge)
  await send(owner, { type: 'saveJournal', revision: 0, day })
  return { ask, coach, send }
}

it('consulta solo comidas confirmadas del titular, respeta correcciones y no guarda respuestas', async () => {
  const { send, ask } = await setup()
  const meal = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', date: day.date, slot: 'Desayuno',
    source: 'text' as const, title: 'Huevo hervido', portions: 1, estimatedKcal: 80, ingredientsVerified: true,
    ingredients: [{ ingredient: 'huevo', quantity: 1, unit: 'unidad' as const }],
  }
  await send(owner, { type: 'saveMeal', mode: 'add', confirmed: true, revision: 0, meal })
  const question = '¿Qué comí hoy?'
  expect((await ask(member, 'diario_01', question)).reply).toContain('Sin comidas confirmadas')
  const answer = await ask(owner, 'diario_01', question)
  expect(answer.reply).toContain('Huevo hervido')
  expect(answer.memory.entries).toEqual([])
  expect((await ask(owner, 'diario_01', question)).repeated).toBe(true)
  await send(owner, { type: 'saveMeal', mode: 'edit', confirmed: true, revision: 1,
    meal: { ...meal, title: 'Huevos', estimatedKcal: 160, portions: 2 } })
  const updated = await ask(owner, 'diario_02', '¿Cuántas calorías registré hoy?')
  expect(updated.reply).toContain('160 kcal')
  expect(updated.reply).not.toContain('Huevo hervido')
  await send(owner, { type: 'removeMeal', revision: 2, mealId: meal.id })
  expect((await ask(owner, 'diario_03', question)).reply).toContain('Sin comidas confirmadas')
})

it('incluye el comentario semanal de cada perfil y lo actualiza al cambiar un plato y borrar una comida', async () => {
  const { send, ask } = await setup()
  const question = '¿Cómo voy esta semana?'
  const wednesday = '2026-12-16'
  // Miércoles a las 10 de la noche en Santo Domingo.
  const now = Date.UTC(2026, 11, 17, 2)
  const ownerNow = { ...owner, now }
  const memberNow = { ...member, now }

  async function changeMenu(actor: Access, change: FoodChange) {
    const { revision, householdId, monday, planRevision } = (await send(actor, { type: 'readFood' })).food!
    const { view, food } = await send(actor, { type: 'changeFood', revision, householdId, monday, planRevision, change })
    const plan = buildFoodPlan({ mode: 'account', view }, food!.settings, food!.exclusions)
    if (plan.status !== 'ready') throw new Error('Falta confirmar las porciones.')
    return { status: 'ready' as const, plan, inventory: { stock: food!.stock } }
  }
  type Menu = Awaited<ReturnType<typeof changeMenu>>
  async function record(actor: Access, { plan }: Menu, dayIndex: number, slot: number, estimatedKcal: number) {
    const { revision } = (await send(actor, { type: 'readDiary' })).diary!
    const { date, dishes } = plan.menu.days[dayIndex]
    const dish = dishes[slot]
    const [{ mealId: id, portions }] = dish.servings
    const meal = { id, date, slot: dish.slot, title: dish.title, portions, estimatedKcal,
      ingredients: recipeAmounts(dish, portions), ingredientsVerified: true, source: 'menu' as const }
    await send(actor, { type: 'saveMeal', mode: 'add', confirmed: true, revision, meal })
    return meal
  }

  const initial = await changeMenu(owner, { type: 'portions', portions: 1 })
  const personal = await changeMenu(member, { type: 'portions', portions: 1 })
  const breakfast = await record(owner, initial, 0, 0, 317)
  const lunch = await record({ ...member, now: Date.UTC(2026, 11, 15, 18) }, personal, 1, 2, 463)
  const dinner = await record(ownerNow, initial, 2, 4, 421)
  const { menu, profile } = initial.plan
  const title = dishAlternatives(menu, [profile], dinner.id)[0].title

  async function check(actor: Access, current: Menu, id: string) {
    const { diary } = await send(actor, { type: 'readDiary' })
    const expected = weeklyFood({ ...current, diary: diary! }, wednesday)
    const { reply, memory } = await ask(actor, id, question)
    expect(reply).toContain(expected.feedback)
    expect(reply).not.toMatch(/kcal|calorías|\b(?:317|421|463|738)\b/i)
    for (const name of [breakfast.title, lunch.title, dinner.title, title]) {
      expect(reply?.toLowerCase()).not.toContain(name.toLowerCase())
    }
    expect(memory.entries).toEqual([])
    return reply
  }

  expect(await check(ownerNow, initial, 'semana_00')).not.toContain('plato distinto')
  const changed = await changeMenu(ownerNow, { type: 'replace', mealId: dinner.id, title })
  const summary = await check(ownerNow, changed, 'semana_01')
  expect(summary).toContain('el lunes y el miércoles')
  expect(summary).toMatch(/cena del miércoles.*plato distinto/)
  expect(summary).not.toContain('martes')
  const separate = await check(memberNow, personal, 'semana_01')
  expect(separate).toContain('una comida el martes')
  expect(separate).not.toMatch(/lunes|miércoles|plato distinto/)
  await send(ownerNow, { type: 'removeMeal', revision: 2, mealId: dinner.id })
  const updated = await check(ownerNow, changed, 'semana_02')
  expect(updated).toContain('una comida el lunes')
  expect(updated).not.toMatch(/martes|miércoles|plato distinto/)
})

function readings({ reply }: CoachResult) {
  expect(reply).toMatch(/\S/)
  return reply?.match(/\b\d+(?:[.,]\d+)?\s*(?:lb|kg|cm)\b/gi) ?? []
}

describe('Consultas privadas de la bitácora en el laboratorio', () => {
  it('aísla los perfiles aun con el mismo identificador y convierte solo el peso solicitado', async () => {
    const { ask, send } = await setup()
    await send(member, {
      type: 'saveJournal', revision: 0,
      day: { date: day.date, weight: { value: 145, unit: 'lb' }, measures: { waist: 75 } },
    })
    await send(owner, { type: 'setWeightUnit', unit: 'kg' })
    expect(readings(await ask(owner, 'mi_peso_01', weight))).toEqual(['72.57 kg'])
    expect(readings(await ask(member, 'mi_peso_01', weight))).toEqual(['145 lb'])
    const selected = await ask(owner, 'dos_medidas', '¿Cómo va mi pierna y mi brazo?')
    expect(readings(selected)).toEqual(['54 cm', '31 cm'])
    expect(selected.reply).not.toMatch(/peso|cintura|pecho|abdomen/i)
  })

  it('usa la corrección más reciente y deja de mostrar la medida al borrar el registro', async () => {
    const { ask, send } = await setup()
    const question = '¿Cómo ha cambiado mi cintura?'
    expect(readings(await ask(owner, 'cintura_1', question))).toEqual(['82 cm'])
    await send(owner, {
      type: 'saveJournal', revision: 1, originalDate: day.date,
      day: { ...day, measures: { ...day.measures, waist: 79 } },
    })
    expect(readings(await ask(owner, 'cintura_2', question))).toEqual(['79 cm'])
    await send(owner, { type: 'removeJournal', revision: 2, date: day.date })
    const after = await ask(owner, 'cintura_3', question)
    expect(after.reply).toMatch(/registro/i)
    expect(after.reply).not.toMatch(/\d/)
  })

  it('omite las medidas de adolescentes y da prioridad al dolor en una pregunta mixta', async () => {
    const { ask, send } = await setup(16)
    const { journal } = await send(member, { type: 'saveJournal', revision: 0, day })
    expect(journal?.records[0].adult).toBe(false)
    const teen = await ask(member, 'medidas_01', '¿Cómo van mi peso y mis medidas?')
    const pain = await ask(owner, 'molestia_01', 'Me duele la cintura, ¿cómo ha cambiado mi peso?')
    expect(teen.reply).toMatch(/actividad|constancia|progreso/i)
    expect(pain.reply).toMatch(/dolor|molestia/i)
    for (const result of [teen, pain]) expect(result.reply).not.toMatch(/\d|\b(?:lb|kg|cm)\b/i)
  })

  it('cobra una sola consulta, no reenvía las cifras al reintentar y conserva solo los recuerdos elegidos', async () => {
    const { ask, coach, send } = await setup()
    const { memory } = await coach(owner, {
      type: 'remember', revision: 0, scope: 'profile', text: 'Prefiero respuestas breves',
    })
    const first = await ask(owner, 'peso_unico', weight)
    expect(readings(first)).toEqual(['160 lb'])
    expect(first.memory).toEqual(memory)
    expect(first.budget).toMatchObject({
      global: { spent: labBudgetStep, held: 0 }, family: { spent: labBudgetStep, held: 0 },
    })
    const retry = await ask(owner, 'peso_unico', weight)
    expect(retry.repeated).toBe(true)
    expect(retry.reply).not.toMatch(/\d|\b(?:lb|kg|cm)\b/i)
    expect(retry.memory).toEqual(memory)
    expect(retry.budget).toEqual(first.budget)
    expect((await coach(owner, { type: 'status' })).memory).toEqual(memory)
    expect((await send(owner, { type: 'export' })).exported).toMatchObject({
      memories: [{ text: 'Prefiero respuestas breves' }],
    })
  })

  it('respeta el límite familiar cuando otra consulta agotó el presupuesto del laboratorio', async () => {
    const { ask, coach } = await setup()
    const budget = (await coach(owner, { type: 'status' })).budget!
    await coach(owner, {
      type: 'setBudget', period: budget.period, global: budget.global.limit, family: labBudgetStep,
      expectedGlobal: budget.global.limit, expectedFamily: budget.family.limit,
    })
    await ask(member, 'plan_hoy_01', '¿Qué toca hoy?')
    await expect(ask(owner, 'peso_pausa', weight)).rejects.toMatchObject({ status: 429 })
    expect((await coach(owner, { type: 'status' })).budget?.family.spent).toBe(labBudgetStep)
  })
})

it('consulta la merienda del menú vigente, sin cruzar turnos ni preferencias de cuentas', async () => {
  const { ask, send } = await setup()
  const question = '¿Qué hay de merienda mañana por la mañana?'
  const preview = await ask(owner, 'menu_001', question)
  expect(preview.reply).toMatch(/Porciones por confirmar.*martes.*15.*Merienda de la mañana/)
  expect(preview.reply).not.toMatch(/tarde|Desayuno|Almuerzo|Cena/)
  const { food, view } = await send(owner, { type: 'readFood' })
  const { revision, householdId, monday, planRevision } = food!
  const change = { type: 'changeFood', revision, householdId, monday, planRevision } as const
  const updated = await send(owner, { ...change, change: { type: 'portions', portions: 1 } })
  const snack = view.snapshot!.active!.days[1].meals[1]
  await send(owner, { ...change, revision: updated.food!.revision,
    change: { type: 'exclude', rule: { kind: 'ingredient', name: snack.ingredients[0],
      from: monday, duration: 'permanent' } } })
  const reply = (await ask(owner, 'menu_002', question)).reply
  expect(reply).toContain('Merienda de la mañana')
  expect(reply).not.toContain(snack.title)
  expect(reply).not.toContain('Porciones por confirmar')
  expect((await ask(member, 'menu_002', question)).reply).toContain('Porciones por confirmar')
  expect((await ask(owner, 'menu_003', '¿Qué hay de almuerzo y cena hoy?')).reply)
    .toMatch(/lunes.*Almuerzo.*Cena/)
})

it('consulta la compra personal con existencias actualizadas y respeta la despensa de otro perfil', async () => {
  const { send, ask } = await setup()
  const query = '¿Qué me falta comprar?'
  expect((await ask(owner, 'compra_01', query)).reply).toContain('Confirma las porciones')
  const scope = async (actor: Access) => {
    const { revision, householdId, monday, planRevision } = (await send(actor, { type: 'readFood' })).food!
    return { revision, householdId, monday, planRevision }
  }
  for (const actor of [owner, member]) {
    await send(actor, { type: 'changeFood', ...await scope(actor), change: { type: 'portions', portions: 1 } })
  }
  const { food, view } = await send(owner, { type: 'readFood' })
  const plan = buildFoodPlan({ mode: 'account', view }, food!.settings, food!.exclusions)
  if (plan.status !== 'ready') throw new Error('Falta menú')
  const { general } = shoppingList(plan.menu, food!.stock)
  const pantry = general.map(({ ingredient, quantity, unit }) => ({ ingredient, quantity, unit }))
  expect((await ask(owner, 'compra_02', query)).reply).toContain('Te falta comprar')
  await send(owner, { type: 'saveStock', ...await scope(owner), pantry, purchased: [] })
  expect((await ask(owner, 'compra_03', query)).reply).toContain('Ya tienes todo')
  expect((await ask(member, 'compra_03', query)).reply).toContain('Te falta comprar')
  expect(shoppingAnswer(query, plan, food!.stock, day.date, 'otro')).toContain('No pude consultar')
  expect(shoppingAnswer(query, plan, { householdId: 'otro' }, day.date, plan.profile.id)).toContain('No pude consultar')
})

it('reserva las existencias de la primera semana antes de consultar la segunda y separa frescos', async () => {
  const { send } = await setup()
  const { food, view } = await send(owner, { type: 'readFood' })
  const plan = buildFoodPlan({ mode: 'account', view }, {
    changes: {}, period: { start: day.date, days: 14 }, portions: 1,
  }, [])
  if (plan.status !== 'ready') throw new Error('Falta menú')
  const first = shoppingList({ ...plan.menu, days: plan.menu.days.slice(0, 7) }, food!.stock)
  const stock = { ...food!.stock, purchased: first.general }
  const answer = (q: string, date = '2026-12-21') => shoppingAnswer(q, plan, stock, date, plan.profile.id)
  const weekly = '¿Qué me falta comprar esta semana?'
  expect(answer(weekly, day.date)).toContain('Ya tienes todo')
  expect(answer(weekly, '2027-01-04')).toContain('no incluye esta semana')
  const second = shoppingList({ ...plan.menu, days: plan.menu.days.slice(7) }, food!.stock)
  const all = answer(weekly)
  const fresh = answer('¿Qué frescos me faltan esta semana?')
  for (const item of second.general) {
    const expected = item.ingredient + ' · ' + item.quantity + ' '
    expect(all).toContain(expected)
    expect(fresh.includes(expected)).toBe(item.fresh)
  }
  const [item] = second.general
  const one = answer('¿Qué me falta comprar de ' + item.ingredient + ' esta semana?')
  expect(one).toContain('Te falta comprar ' + item.ingredient + ' · ' + item.quantity + ' ')
  expect(one.match(/ · /g)).toHaveLength(1)
  expect(answer('¿Qué me falta comprar de ' + first.general[0].ingredient + ' esta semana?', day.date))
    .toContain('Ya tienes suficiente')
  const monthly = buildFoodPlan({ mode: 'account', view }, {
    changes: {}, period: { month: '2026-12' }, portions: 1,
  }, [])
  const month = shoppingAnswer('Lista de compras', monthly, stock, day.date, plan.profile.id)
  expect(month).toMatch(/martes,? 1 dic.*jueves,? 31 dic.*Te falta comprar/)
  const partial = shoppingAnswer(weekly, monthly, stock, '2027-01-01', plan.profile.id)
  expect(partial).toMatch(/lunes,? 28 dic.*jueves,? 31 dic/)
})

it('el coach consulta la receta y las cantidades vigentes del titular', async () => {
  const { ask, send } = await setup()
  const question = '¿Cómo preparo el desayuno del lunes?'
  const { food } = await send(owner, { type: 'readFood' })
  const { revision, householdId, monday, planRevision } = food!
  const change = { type: 'changeFood', revision, householdId, monday, planRevision } as const
  const updated = await send(owner, { ...change, change: { type: 'portions', portions: 2 } })
  const plan = buildFoodPlan({ mode: 'account', view: updated.view }, updated.food!.settings, updated.food!.exclusions)
  const [dish] = menuRows(plan, monday)!
  const response = (await ask(owner, 'recipe_01', question)).reply!
  expect(response).toContain(dish.title)
  expect(response).toContain('Ingredientes para 2 porciones')
  for (const { ingredient, quantity, unit } of recipeAmounts(dish, 2))
    expect(response).toContain(ingredient + ' · ' + quantity + ' ' + unit)
  for (const step of recipeGuide(dish.title)!.steps) expect(response).toContain(step)
  expect((await ask(member, 'recipe_01', question)).reply).toContain('Confirma las porciones')
  expect((await ask(owner, 'recipe_02', 'Dame la receta de la merienda')).reply).toContain('mañana o de la tarde')
  const snack = (await ask(owner, 'recipe_03', '¿Cómo se prepara la merienda de la tarde?')).reply!
  expect(snack).toContain('Merienda de la tarde')
  expect(snack).not.toContain('Para una porción, sirve')
  if (plan.status !== 'ready') throw new Error('Falta menú')
  const title = dishAlternatives(plan.menu, [plan.profile], dish.id)[0].title
  await send(owner, { ...change, revision: updated.food!.revision,
    change: { type: 'replace', mealId: dish.id, title } })
  const replacement = (await ask(owner, 'recipe_04', question)).reply!
  expect(replacement).toContain(title)
  expect(replacement).not.toContain(dish.title)
  expect(replacement).toContain(recipeGuide(title)!.steps[0])
})

it('responde al preguntar por una proyección sin convertir registros pasados en predicciones', async () => {
  const { ask } = await setup(16)
  const question = '¿Cuánto pesaré en seis meses?'
  const adult = (await ask(owner, 'horizonte_01', question)).reply
  expect(adult).toContain('Todavía no hay una estimación de peso a tres o seis meses')
  expect(adult).not.toMatch(/160 lb|\d+ kg/)
  const teen = (await ask(member, 'horizonte_01', question)).reply
  expect(teen).toContain('Puedes consultar tu actividad y tu constancia')
  expect(teen).not.toMatch(/160 lb|\d+ kg|seis meses/)
})
