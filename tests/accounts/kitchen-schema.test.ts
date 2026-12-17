import { describe, expect, it } from 'vitest'
import { parseCommand } from '../../server/commands'
import type { KitchenCommand, KitchenShare } from '../../src/contracts/kitchen'
import { generatePlan } from '../../src/domain/plan'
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
