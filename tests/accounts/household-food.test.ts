import { beforeAll, describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { projectHouseholdFood, type HouseholdFoodRequest } from '../../server/accounts/household-food'
import { Denied } from '../../server/port'
import { memoryStore } from '../../server/store'
import type { AccountCommand } from '../../src/contracts/accounts'
import { example } from '../domain/example'

const monday = '2026-12-28'
const dinner = { date: monday, slot: 'Cena' }

// Las vistas salen del motor local de cuentas después de aceptar y corregir cada semana.
async function setup() {
  const store = memoryStore()
  const email = (name: string) => name + '@example.test'
  const call = (name: string, command: AccountCommand) => store.run(tx => execute(tx, {
    identity: { name, email: email(name), sub: name }, ownerSub: 'ana',
    allowTeens: false, now: Date.UTC(2026, 11, 31, 12),
  }, command))
  await call('ana', { type: 'createFamily', name: 'Familia', household: 'Norte' })
  const homes = (await call('ana', { type: 'addHousehold', name: 'Sur' })).view.family!.households
  for (const name of ['juan', 'sol', 'luz', 'eva']) {
    const role = name === 'eva' ? 'admin' : 'member'
    const { invitationToken } = await call('ana', {
      type: 'invite', role, email: email(name), householdId: name === 'sol' ? homes[1].id : undefined,
    })
    await call(name, { type: 'acceptInvite', token: invitationToken!, age: example.age })
  }
  await call('eva', { type: 'createFamily', name: 'Otro grupo', household: 'Norte' })

  async function cook(name: string, portions: number) {
    const draft = (await call(name, {
      type: 'planner', revision: 0, action: { type: 'generate', answers: example },
    })).view.snapshot!.draft!
    const meals = draft.days[0].meals
    await call(name, { type: 'planner', revision: 1, action: {
      type: 'replace', mealId: meals[0].id, title: name === 'ana' ? 'Casabe con aguacate' : 'Chía con mango',
    } })
    await call(name, { type: 'planner', revision: 2, action: {
      type: 'replace', mealId: meals[4].id, title: name === 'ana' ? 'Pasta con tomate' : 'Guiso de lentejas',
    } })
    const { view } = await call(name, { type: 'planner', revision: 3, action: { type: 'accept' } })
    const id = view.snapshot!.profile.id
    const householdId = view.family!.members.find(member => member.id === id)!.householdId
    return { view, profile: { id, householdId, portions }, authorized: true as const }
  }
  const holder = await cook('ana', 1)
  const guest = await cook('juan', 1.5)
  const elsewhere = await cook('sol', 1)
  const outsider = await cook('eva', 1)
  const third = await cook('luz', 1)
  const shared = holder.view.snapshot!.active!.days.slice(0, 5).map(({ date }) => ({ date, slot: 'Cena' }))
  const request: HouseholdFoodRequest = {
    holder, participants: [guest], shared, stock: { householdId: holder.profile.householdId },
  }
  return { request, guest, elsewhere, outsider, third }
}

let data: Awaited<ReturnType<typeof setup>>
beforeAll(async () => { data = await setup() })

describe('Proyección interna de cocina y compras', () => {
  it('comparte solo cinco cenas y conserva las selecciones compatibles, las porciones y las semanas originales', () => {
    const { request, guest } = data
    const mealId = guest.view.snapshot!.active!.days[0].meals[4].id
    const input = { ...request, participants: [
      { ...guest, profile: { ...guest.profile, portionsByMeal: { [mealId]: 0.75 } } },
    ] }
    const original = structuredClone(input)
    const result = projectHouseholdFood(input)
    expect(result.cooking.map(({ date, slot }) => ({ date, slot }))).toEqual(request.shared)
    expect(result.cooking[0]).toMatchObject({ title: 'Pasta con tomate', cooking: 'shared', portions: 1.75 })
    expect(result.cooking[1].portions).toBe(2.5)
    expect(result.personal.flatMap(day => day.meals)).toHaveLength(35)
    expect(result.personal[0].meals[0]).toMatchObject({ title: 'Casabe con aguacate', cooking: 'individual' })
    expect(result.personal[5].meals[4].cooking).toBe('individual')
    expect(result.personal[0].meals[4]).toMatchObject({ title: 'Pasta con tomate', portions: 1 })
    expect(projectHouseholdFood(input)).toEqual(result)
    expect(input).toEqual(original)
  })

  it('mantiene privados los perfiles, las restricciones, los registros y los platos individuales ajenos', () => {
    const { request, guest } = structuredClone(data)
    Object.assign(guest.view.snapshot!, { diary: ['registro-privado'], diagnosis: 'dato-privado' })
    const result = projectHouseholdFood({ ...request, participants: [
      { ...guest, profile: { ...guest.profile, professionalAvoid: ['pepino'], intolerances: ['leche'] } },
    ] })
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain(guest.profile.id)
    expect(serialized).not.toContain(guest.view.email)
    expect(serialized).not.toMatch(/@|registro-privado|dato-privado|allergies|professionalAvoid|intolerances|Chía con mango/)
    expect(Object.keys(result).sort()).toEqual(['cooking', 'monday', 'personal', 'shopping'])
  })

  it('separa dos hogares, otra familia y un tercero de la misma casa sin autorización', () => {
    const { request, elsewhere, outsider, third, guest } = data
    const uninvited = third.profile.id
    for (const participant of [elsewhere, outsider]) {
      expect(() => projectHouseholdFood({ ...request, participants: [participant] })).toThrow(Denied)
    }
    const revoked = structuredClone(guest)
    Object.assign(revoked, { authorized: false })
    expect(() => projectHouseholdFood({ ...request, participants: [revoked] })).toThrow(Denied)
    expect(() => projectHouseholdFood({ ...request, shared: [
      { ...dinner, profileIds: [request.holder.profile.id, uninvited] },
    ] })).toThrow(Denied)
    expect(() => projectHouseholdFood({ ...request, stock: { householdId: elsewhere.profile.householdId } })).toThrow(Denied)
    expect(() => projectHouseholdFood({ ...request, stock: { ...request.stock, profileIds: [uninvited] } })).toThrow(Denied)
    expect(() => projectHouseholdFood({ ...request, absences: [{ ...dinner, profileId: uninvited }] })).toThrow(Denied)
  })

  it('rechaza vistas inconsistentes, duplicadas, inactivas y membresías que solo constan en un sentido', () => {
    const { request, guest } = data
    const invalid = [
      { ...guest, view: { ...guest.view, email: 'otro@example.test' } },
      { ...guest, view: { ...guest.view, role: 'admin' as const } },
      { ...guest, view: { ...guest.view, status: 'inactive' as const } },
      { ...guest, profile: { ...guest.profile, id: 'otro' } },
    ]
    for (const participant of invalid) {
      expect(() => projectHouseholdFood({ ...request, participants: [participant] })).toThrow(Denied)
    }
    expect(() => projectHouseholdFood({ ...request, participants: [guest, guest] })).toThrow(Denied)
    const broken = structuredClone(guest)
    broken.view.snapshot!.active!.profileId = request.holder.profile.id
    expect(() => projectHouseholdFood({ ...request, participants: [broken] })).toThrow(Denied)
    const moved = structuredClone(guest)
    moved.view.family!.members = moved.view.family!.members.filter(m => m.id !== request.holder.profile.id)
    expect(() => projectHouseholdFood({ ...request, participants: [moved] })).toThrow(Denied)
  })

  it('respeta la alergia del cuestionario aunque el perfil adicional sea más permisivo', () => {
    const { request, guest } = structuredClone(data)
    guest.view.snapshot!.answers.allergies = ['Gluten']
    const result = projectHouseholdFood({ ...request, participants: [
      { ...guest, profile: { ...guest.profile, allergies: ['Ninguna'] } },
    ] })
    expect(result.cooking[0].title).toBe('Guiso de lentejas')
    expect(result.cooking.flatMap(d => d.ingredients).some(i => i.ingredient.includes('trigo'))).toBe(false)
  })

  it.each([undefined, true])('si no hay cena común solo muestra la preparación propia (stableOrder %s)', stableOrder => {
    const { request, guest } = data
    const { holder } = request
    const professionalAvoid = ['pollo', 'lentejas', 'pasta de trigo', 'guandules', 'pescado', 'habichuelas', 'berenjena', 'auyama']
    const a = { ...holder, authorized: true as const, profile: { ...holder.profile, professionalAvoid } }
    const b = { ...guest, profile: { ...guest.profile, exclusions: [
        { kind: 'ingredient', name: 'huevo', from: monday, duration: 'week' },
    ] as const } }
    const common = { shared: [dinner], stock: request.stock, stableOrder }
    const first = projectHouseholdFood({ ...common, holder: a, participants: [b] })
    const second = projectHouseholdFood({ ...common, holder: b, participants: [a] })
    expect(first.cooking).toMatchObject([{ cooking: 'separate', title: 'Tortilla de espinaca', portions: 1 }])
    expect(second.cooking).toMatchObject([{ cooking: 'separate', title: 'Guiso de lentejas', portions: 1.5 }])
    expect(JSON.stringify(first)).not.toContain('Guiso de lentejas')
    expect(JSON.stringify(second)).not.toContain('Tortilla de espinaca')
    expect(first.shopping.general.some(item => item.ingredient === 'lentejas')).toBe(true)
    expect(second.shopping.general.some(item => item.ingredient === 'huevo')).toBe(true)
    if (stableOrder) expect(first.shopping).toEqual(second.shopping)
  })

  it('ordena por ID para resolver elecciones y compras, sin cambiar la agenda privada de quien consulta', () => {
    const { request, guest } = data
    const holder = { ...request.holder, authorized: true as const }
    const ids = [holder.profile.id, guest.profile.id]
    const reversed = [...ids].reverse()
    const expected = ids[0] < ids[1] ? 'Pasta con tomate' : 'Guiso de lentejas'
    const forward = {
      ...request, stableOrder: true, shared: [{ ...dinner, profileIds: reversed }],
      stock: { ...request.stock, profileIds: ids },
    }
    const inverse = {
      ...forward, holder: guest, participants: [holder], shared: [{ ...dinner, profileIds: ids }],
      stock: { ...request.stock, profileIds: reversed },
    }
    const original = structuredClone([forward, inverse])
    const first = projectHouseholdFood(forward)
    const second = projectHouseholdFood(inverse)
    expect(first.cooking).toMatchObject([{ title: expected, cooking: 'shared', portions: 2.5 }])
    expect(second.cooking).toEqual(first.cooking)
    expect(second.shopping).toEqual(first.shopping)
    expect(first.personal[0].meals[0].title).toBe('Casabe con aguacate')
    expect(second.personal[0].meals[0].title).toBe('Chía con mango')
    expect(first.personal[0].meals[4]).toMatchObject({ title: expected, portions: 1 })
    expect(second.personal[0].meals[4]).toMatchObject({ title: expected, portions: 1.5 })
    expect(JSON.stringify(first)).not.toContain(guest.profile.id)
    expect(JSON.stringify(second)).not.toContain(holder.profile.id)
    expect([forward, inverse]).toEqual(original)
    expect(projectHouseholdFood({ ...forward, stableOrder: false }).cooking[0].title).toBe('Pasta con tomate')
    expect(projectHouseholdFood({ ...inverse, stableOrder: false }).cooking[0].title).toBe('Guiso de lentejas')
  })

  it('mantiene la alternativa y los totales al invertir tres vistas y el orden de los participantes', () => {
    const { request, guest, third } = data
    const a = { ...request.holder, authorized: true as const,
      profile: { ...request.holder.profile, professionalAvoid: ['lentejas'], portions: 0.1 } }
    const b = { ...guest, profile: { ...guest.profile, allergies: ['Gluten'], portions: 0.2 } }
    const c = { ...third, profile: { ...third.profile, portions: 0.3 } }
    const common = { ...request, stableOrder: true, absences: [{ ...request.shared[1], profileId: c.profile.id }] }
    const first = projectHouseholdFood({ ...common, holder: a, participants: [b, c] })
    const second = projectHouseholdFood({ ...common, holder: b, participants: [c, a] })
    const last = projectHouseholdFood({ ...common, holder: c, participants: [b, a] })
    expect(first.cooking[0].title).not.toMatch(/Pasta con tomate|Guiso de lentejas/)
    expect(first.cooking[0].portions).toBe(0.6)
    expect(first.cooking[1].portions).toBe(0.3)
    expect(second.cooking).toEqual(first.cooking)
    expect(last.cooking).toEqual(first.cooking.filter(dish => dish.date !== request.shared[1].date))
    expect(second.shopping).toEqual(first.shopping)
    expect(last.shopping).toEqual(first.shopping)
  })

  it('descuenta una ausencia solo en ese turno, mantiene lo comprado y muestra el sobrante', () => {
    const { request, guest } = data
    const list = projectHouseholdFood(request).shopping
    const amount = list.general.find(item => item.ingredient === 'albahaca')!.quantity
    const herb = { ingredient: 'albahaca', unit: 'g' as const, quantity: 1 }
    const stock = { ...request.stock, pantry: [herb], purchased: [{ ...herb, quantity: amount - 1 }] }
    const absent = { ...dinner, profileId: guest.profile.id }
    const result = projectHouseholdFood({ ...request, stock, absences: [absent] })
    expect(result.cooking).toHaveLength(4)
    expect(result.personal[0].meals[4]).toMatchObject({ title: 'Pasta con tomate', cooking: 'individual' })
    expect(result.shopping.leftovers).toEqual([{ ...herb, quantity: 7.5 }])
    const adjusted = result.shopping.general.find(item => item.ingredient === 'albahaca')
    expect(adjusted).toMatchObject({ quantity: amount - 7.5, toBuy: 0 })
    expect(result.shopping.freshWeeks[0].items).toContainEqual(adjusted)
    expect(stock.purchased[0].quantity).toBe(amount - 1)
  })

  it('oculta al titular ausente la cena de los demás y conserva su plan original', () => {
    const { request, guest, third } = data
    const result = projectHouseholdFood({ ...request, participants: [guest, third],
      absences: [{ ...dinner, profileId: request.holder.profile.id }],
    })
    expect(result.cooking).toHaveLength(4)
    expect(result.cooking.some(item => item.date === monday)).toBe(false)
    expect(result.personal[0].meals.map(item => item.slot)).not.toContain('Cena')
    expect(result.personal[1].meals).toHaveLength(5)
    expect(request.holder.view.snapshot!.active!.days[0].meals[4].title).toBe('Pasta con tomate')
  })

  it('no revela datos privados de terceros en los errores de validación', () => {
    const { request, guest } = data
    const profile = { ...guest.profile, professionalAvoid: ['detalle privado'] }
    expect(() => projectHouseholdFood({ ...request, participants: [{ ...guest, profile }] }))
      .toThrow('Revisa los datos de cocina y compras del hogar.')
  })

  it('falla sin inventar porciones o recetas y rechaza turnos duplicados o fuera de la semana', () => {
    const { request, guest } = structuredClone(data)
    expect(() => projectHouseholdFood({ ...request, shared: [dinner, dinner] })).toThrow(Denied)
    expect(() => projectHouseholdFood({ ...request, shared: [{ ...dinner, date: '2027-01-04' }] })).toThrow(Denied)
    expect(() => projectHouseholdFood({ ...request, participants: [
      { ...guest, profile: { ...guest.profile, portions: 0 } },
    ] })).toThrow(Denied)
    guest.view.snapshot!.active!.days[0].meals[4].title = 'Receta desconocida'
    expect(() => projectHouseholdFood({ ...request, participants: [guest] })).toThrow(/revisión/)
  })
})
