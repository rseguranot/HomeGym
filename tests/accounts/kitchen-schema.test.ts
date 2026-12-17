import { describe, expect, it } from 'vitest'
import { parseCommand } from '../../server/commands'
import type { KitchenCommand, KitchenShare } from '../../src/contracts/kitchen'
import { dailyMeals } from '../../src/domain/menu'
import { generatePlan } from '../../src/domain/plan'
import { menuDates, type MenuPeriod } from '../../src/food/calendar'
import { example } from '../domain/example'

const holder = 'perfil-a'
const guest = 'perfil-b'
const dinner = { date: '2026-12-28', slot: 'Cena' }
const exclusion = { kind: 'ingredient', name: 'tofu', from: dinner.date, duration: 'week' } as const
const rice = { ingredient: 'arroz', unit: 'g', quantity: 125.5 } as const

function proposal(today = new Date(2026, 11, 31, 12)): KitchenShare {
  const plan = generatePlan(holder, example, 1, today)
  return {
    householdId: 'casa-1', monday: plan.monday, planRevision: plan.revision,
    profileIds: [guest, holder], portions: 1.25,
    meals: plan.days.flatMap(day => day.meals.map(({ id, title }) => ({ id, title, portions: 0.75 }))),
    shared: plan.days.map(day => ({ date: day.date, slot: 'Cena' })),
    absences: [{ date: plan.days[6].date, slot: 'Merienda de la mañana' }],
    exclusions: [{ ...exclusion, from: plan.monday }],
    intolerances: ['amaranto'], professionalAvoid: ['arándanos'],
  }
}

function extended(period: MenuPeriod, today?: Date): KitchenShare {
  const days = menuDates(period).map((date, i) => ({
    date, meals: dailyMeals(example, holder + '-' + date, i),
  }))
  return {
    ...proposal(today), period,
    meals: days.flatMap(day => day.meals.map(({ id, title }) => ({ id, title, portions: 0.75 }))),
    shared: days.flatMap(day => day.meals.map(({ slot }) => ({ date: day.date, slot }))),
    absences: [], exclusions: [],
  }
}

function publish(share: unknown) {
  return { type: 'shareKitchen', revision: 0, share }
}

function rejected(payload: unknown) {
  const body = JSON.stringify(payload)
  // Debe fallar el esquema y no el límite global de tamaño del transporte.
  expect(() => parseCommand(body)).toThrow(expect.objectContaining({ status: 400 }))
}

describe('Contratos de cocina en parseCommand', () => {
  it('acepta la semana de E1, grupos de dos a cinco, revocación y compra opcional', () => {
    const share = proposal()
    const commands: KitchenCommand[] = [
      { type: 'shareKitchen', revision: 0, share },
      { type: 'shareKitchen', revision: 2, share: {
        ...share, profileIds: [guest, 'p3', 'p4', 'p5', holder], shared: [], absences: [],
        exclusions: [{ ...exclusion, kind: 'dish', name: 'Chía con mango', from: '2025-01-01', duration: 'permanent' }],
      } },
      { type: 'shareKitchen', revision: 3, share: null },
      { type: 'kitchen' },
      { type: 'kitchen', pantry: [rice, { ingredient: 'leche', unit: 'ml', quantity: 0 }],
        purchased: [{ ingredient: 'limón', unit: 'unidad', quantity: 0.0625 }] },
    ]
    for (const cmd of commands) expect(parseCommand(JSON.stringify(cmd))).toEqual(cmd)
  })

  it('permite los 35 turnos de una semana con 29 de febrero', () => {
    const leap = new Date(2028, 1, 29, 12)
    const share = proposal(leap)
    const { days } = generatePlan(holder, example, 1, leap)
    share.shared = days.flatMap(day => day.meals.map(({ slot }) => ({ date: day.date, slot })))
    expect(share.shared).toHaveLength(35)
    const cmd = publish(share)
    expect(parseCommand(JSON.stringify(cmd))).toEqual(cmd)
  })

  it.each([
    { period: { start: dinner.date, days: 7 }, count: 35 },
    { period: { start: dinner.date, days: 14 }, count: 70 },
    { period: { month: '2026-12' }, count: 155 },
    { period: { month: '2027-01' }, count: 155 },
    { period: { month: '2026-02' }, count: 140, today: new Date(2026, 0, 26, 12) },
    { period: { month: '2028-02' }, count: 145, today: new Date(2028, 1, 29, 12) },
    { period: { month: '2027-04' }, count: 150, today: new Date(2027, 3, 15, 12) },
  ] as const)('acepta los $count turnos de $period sin depender del orden', row => {
    const share = extended(row.period, 'today' in row ? row.today : undefined)
    expect(share.meals).toHaveLength(row.count)
    expect(share.shared).toHaveLength(row.count)
    share.meals.reverse()
    share.absences = [...share.shared].reverse()
    const cmd = publish(share)
    expect(parseCommand(JSON.stringify(cmd))).toEqual(cmd)
  })

  it('exige el lunes aceptado o un mes que se cruce con esa semana y prohíbe elegirlo al consultar', () => {
    const share = proposal()
    for (const period of [
      null, {}, { start: dinner.date }, { days: 7 }, { start: dinner.date, days: '7' },
      { start: dinner.date, days: 10 }, { start: '2026-12-29', days: 7 },
      { start: dinner.date, days: 7, month: '2026-12' }, { month: '2027-01', extra: 1 },
      { month: '2027-1' }, { month: '2027-00' }, { month: '2027-13' }, { month: '2027-01-01' },
    ]) rejected(publish({ ...share, period }))
    rejected(publish(extended({ start: '2027-01-04', days: 14 })))
    rejected(publish(extended({ month: '2027-02' })))
    rejected(publish(extended({ month: '2026-11' })))
    rejected({ type: 'kitchen', period: { month: '2027-01' } })
    rejected({ type: 'kitchen', monday: dinner.date })
    rejected({ ...publish(share), period: { start: dinner.date, days: 7 } })
  })

  it('limita platos, turnos compartidos y ausencias a las fechas del período seleccionado', () => {
    const share = extended({ month: '2027-01' })
    const first = share.meals[0]
    rejected(publish({ ...share, meals: share.meals.slice(1) }))
    rejected(publish({ ...share, meals: [...share.meals, { ...first, id: 'adicional' }] }))
    for (const id of [
      holder + '-2026-12-31-m0', holder + '-2027-02-01-m0', holder + '-2027-01-01-m5',
      holder + '-2027-01-01-m00', share.meals[1].id, guest + '-2027-01-01-m0',
    ]) rejected(publish({ ...share, meals: [{ ...first, id }, ...share.meals.slice(1)] }))
    for (const field of ['shared', 'absences']) {
      for (const date of ['2026-12-31', '2027-02-01', '2027-01-32']) {
        rejected(publish({ ...share, [field]: [{ date, slot: 'Cena' }] }))
      }
      rejected(publish({ ...share, [field]: [...share.shared, share.shared[0]] }))
    }
    const twoWeeks = extended({ start: dinner.date, days: 14 })
    rejected(publish({ ...twoWeeks, meals: twoWeeks.meals.slice(0, 35) }))
    rejected(publish({ ...twoWeeks, absences: [{ date: '2027-01-11', slot: 'Almuerzo' }] }))
    rejected(publish({ ...twoWeeks, shared: [{ date: '2027-01-10', slot: 'Brunch' }] }))
  })

  it('admite identificadores importados solo en los días cubiertos por el plan aceptado', () => {
    const share = extended({ start: dinner.date, days: 14 })
    share.meals[0].id = 'importado-1'
    const cmd = publish(share)
    expect(parseCommand(JSON.stringify(cmd))).toEqual(cmd)
    share.meals[35].id = 'importado-2'
    rejected(publish(share))
  })

  it('incluye las exclusiones vigentes al empezar y terminar un mes con semanas parciales', () => {
    // Abril comienza el jueves 1 y termina el viernes 30. El plan se aceptó a mitad de mes.
    const share = extended({ month: '2027-04' }, new Date(2027, 3, 15, 12))
    share.exclusions = [
      { ...exclusion, from: '2027-03-29' },
      { ...exclusion, name: 'pescado', from: '2027-03-31' },
      { ...exclusion, name: 'pepino', from: '2027-04-30' },
      { ...exclusion, name: 'huevo', duration: 'permanent', from: '2026-01-01' },
    ]
    const cmd = publish(share)
    expect(parseCommand(JSON.stringify(cmd))).toEqual(cmd)
    for (const rule of [
      { ...exclusion, from: '2027-03-28' }, { ...exclusion, from: '2027-05-01' },
      { ...exclusion, from: '2027-05-01', duration: 'permanent' },
    ]) rejected(publish({ ...share, exclusions: [rule] }))
  })

  it('rechaza propiedades ajenas en cada nivel, incluidas instrucciones y datos del diario', () => {
    const share = proposal()
    rejected({ ...publish(share), owner: holder })
    rejected(publish({ ...share, diary: [] }))
    rejected(publish({ ...share, meals: share.meals.map(meal => ({ ...meal, steps: ['cocinar'] })) }))
    rejected(publish({ ...share, shared: [{ ...dinner, profileIds: [holder, guest] }] }))
    rejected(publish({ ...share, absences: [{ ...dinner, profileId: guest }] }))
    rejected(publish({ ...share, exclusions: [{ ...exclusion, instructions: 'texto' }] }))
    rejected({ type: 'kitchen', householdId: 'otra' })
    rejected({ type: 'kitchen', pantry: [{ ...rice, estimatedKcal: 200 }] })
    rejected({ type: 'kitchen', purchased: [{ ...rice, recipe: {} }] })
    rejected({ type: 'shareKitchen', revision: 0 })
    rejected(publish({ ...share, shared: undefined }))
  })

  it('exige un lunes civil y turnos únicos de la semana, incluso si cambia el año', () => {
    const share = proposal()
    for (const monday of ['2026-12-29', '2026-02-29', '2026-12-28T00:00:00Z', '2026-1-5']) {
      rejected(publish({ ...share, monday }))
    }
    for (const field of ['shared', 'absences']) {
      for (const turns of [
        [dinner, dinner], [{ ...dinner, slot: 'Brunch' }], [{ ...dinner, date: '2026-12-27' }],
        [{ ...dinner, date: '2027-01-04' }], [{ ...dinner, date: '2026-12-32' }],
        Array(36).fill(dinner),
      ]) rejected(publish({ ...share, [field]: turns }))
    }
    for (const changes of [
      { from: '2026-02-29' }, { from: '2026-12-27' }, { from: '2027-01-04' },
      { duration: 'month' }, { kind: 'recipe' },
    ]) rejected(publish({ ...share, exclusions: [{ ...exclusion, ...changes }] }))
  })

  it('comprueba los identificadores y el titular de los platos de E1 sin exigir un orden', () => {
    const share = proposal()
    for (const profileIds of [
      [holder], [holder, holder], [guest, 'p3'], [holder, guest, 'p3', 'p4', 'p5', 'p6'],
      [holder, ''], [holder, 'perfil ajeno'], [holder, 'a'.repeat(161)],
    ]) rejected(publish({ ...share, profileIds }))
    rejected(publish({ ...share, householdId: 'otro/hogar' }))
    const first = share.meals[0]
    for (const id of ['', 'plato/1', 'x'.repeat(161), first.id.replace(holder, guest),
      holder + '-2026-12-28-m5', holder + '-2027-01-04-m0']) {
      rejected(publish({ ...share, meals: [{ ...first, id }, ...share.meals.slice(1)] }))
    }
    rejected(publish({ ...share, meals: share.meals.slice(1) }))
    rejected(publish({ ...share, meals: [...share.meals, { ...first, id: 'otro' }] }))
    rejected(publish({ ...share, meals: [...share.meals.slice(1), share.meals[1]] }))
  })

  it('limita textos y listas de restricciones, existencias y compras', () => {
    const share = proposal()
    for (const text of ['', ' ', 'a'.repeat(71), 'a\nb', 'a\u200bb', '<b>Arroz</b>']) {
      rejected(publish({ ...share, meals: share.meals.map(meal => ({ ...meal, title: text })) }))
      rejected(publish({ ...share, professionalAvoid: [text] }))
      rejected(publish({ ...share, intolerances: [text] }))
      rejected(publish({ ...share, exclusions: [{ ...exclusion, name: text }] }))
      rejected({ type: 'kitchen', purchased: [{ ...rice, ingredient: text }] })
    }
    for (const field of ['intolerances', 'professionalAvoid']) {
      rejected(publish({ ...share, [field]: Array(65).fill('arroz') }))
    }
    rejected(publish({ ...share, exclusions: Array(101).fill(exclusion) }))
    for (const field of ['pantry', 'purchased']) {
      rejected({ type: 'kitchen', [field]: Array(65).fill(rice) })
      rejected({ type: 'kitchen', [field]: [{ ...rice, unit: 'kg' }] })
    }
  })

  it('rechaza revisiones inseguras y cantidades negativas, no finitas o con precisión excesiva', () => {
    const share = proposal()
    for (const revision of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1']) {
      rejected({ ...publish(share), revision })
      rejected(publish({ ...share, planRevision: revision }))
    }
    for (const portions of [-1, 0, 101, 1.0001, 1e-20, null, '2']) {
      rejected(publish({ ...share, portions }))
      rejected(publish({ ...share, meals: [{ ...share.meals[0], portions }, ...share.meals.slice(1)] }))
    }
    for (const quantity of [-1, 1_000_001, 1.00001, 1e-20, null, '5']) {
      rejected({ type: 'kitchen', pantry: [{ ...rice, quantity }] })
    }
    // JSON.stringify convierte Infinity en null. Probar el desbordamiento en el cuerpo original.
    const body = JSON.stringify(publish(share)).replace('"portions":1.25', '"portions":1e999')
    expect(() => parseCommand(body)).toThrow(expect.objectContaining({ status: 400 }))
    expect(() => parseCommand('{"type":"kitchen","pantry":[{"ingredient":"arroz","unit":"g","quantity":1e999}]}'))
      .toThrow(expect.objectContaining({ status: 400 }))
  })
})
