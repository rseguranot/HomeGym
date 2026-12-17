import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { Denied } from '../../server/port'
import { memoryStore } from '../../server/store'
import type { Plan } from '../../src/contracts'
import type { AccountCommand } from '../../src/contracts/accounts'
import type { KitchenCommand, KitchenShare } from '../../src/contracts/kitchen'
import { mealAlternatives } from '../../src/domain/menu'
import { example } from '../domain/example'

const monday = '2026-12-28'
const dinner = { date: monday, slot: 'Cena' }
const tuesday = { date: '2026-12-29', slot: 'Cena' }
const empty = { revision: 0, share: null }
const email = (name: string) => name + '@example.test'
type Person = { id: string; householdId: string; plan: Plan; portions: number }

function proposal(person: Person, ...others: Person[]): KitchenShare {
  const { plan, householdId, portions } = person
  return {
    householdId, monday: plan.monday, planRevision: plan.revision,
    profileIds: [person, ...others].map(p => p.id), portions,
    meals: plan.days.flatMap(day => day.meals.map(({ id, title }) => ({ id, title, portions }))),
    shared: plan.days.slice(0, 2).map(day => ({ date: day.date, slot: 'Cena' })),
    absences: [], exclusions: [], intolerances: [], professionalAvoid: [],
  }
}

async function setup() {
  const store = memoryStore()
  const now = Date.UTC(2026, 11, 31, 12)
  const call = async (name: string, command: AccountCommand, at = now) => {
    const cmd = parseCommand(JSON.stringify(command))
    return store.run(tx => execute(tx, {
      identity: { name, email: email(name), sub: name }, ownerSub: 'ana', allowTeens: false, now: at,
    }, cmd))
  }
  const request = async (name: string, cmd: KitchenCommand) => {
    const result = await call(name, cmd)
    if (!result.kitchen) throw new Error('Falta el resultado de cocina.')
    return result.kitchen
  }
  const read = (name: string, stock: Omit<Extract<KitchenCommand, { type: 'kitchen' }>, 'type'> = {}) =>
    request(name, { type: 'kitchen', ...stock })
  const publish = (name: string, share: KitchenShare | null, revision = 0) =>
    request(name, { type: 'shareKitchen', revision, share })

  await call('ana', { type: 'createFamily', name: 'Robles', household: 'Norte' })
  const homes = (await call('ana', { type: 'addHousehold', name: 'Sur' })).view.family!.households
  async function join(name: string, householdId = homes[0].id) {
    const { invitationToken } = await call('ana', {
      type: 'invite', email: email(name), role: 'member', householdId,
    })
    return (await call(name, { type: 'acceptInvite', token: invitationToken!, age: example.age })).view
  }
  async function cook(name: string, portions = 1, at = now): Promise<Person> {
    const { view } = await call(name, {
      type: 'planner', revision: 0, action: { type: 'generate', answers: example },
    }, at)
    const meals = view.snapshot!.draft!.days[0].meals
    await call(name, { type: 'planner', revision: 1, action: {
      type: 'replace', mealId: meals[0].id, title: name === 'ana' ? 'Casabe con aguacate' : 'Chía con mango',
    } })
    await call(name, { type: 'planner', revision: 2, action: {
      type: 'replace', mealId: meals[4].id, title: 'Pasta con tomate',
    } })
    const accepted = (await call(name, { type: 'planner', revision: 3, action: { type: 'accept' } })).view
    const id = accepted.snapshot!.profile.id
    const householdId = accepted.family!.members.find(member => member.id === id)!.householdId
    return { id, householdId, plan: accepted.snapshot!.active!, portions }
  }
  await join('juan')
  const ana = await cook('ana')
  const juan = await cook('juan', 1.5)
  const a = proposal(ana, juan)
  const b = proposal(juan, ana)
  b.meals[4].portions = 0.75
  const authorize = () => Promise.all([publish('ana', a), publish('juan', b)])
  const move = (memberId: string, householdId: string) => call('ana', { type: 'move', memberId, householdId })
  return { call, read, publish, join, cook, move, homes, ana, juan, a, b, authorize }
}

describe('Cocina y compras con autorización recíproca', () => {
  it('mantiene los permisos al comprar y los retira al cambiar el menú compartido', async () => {
    const { call, read, authorize, ana } = await setup()
    await authorize()
    const scope = { monday, householdId: ana.householdId, planRevision: ana.plan.revision }
    await call('ana', { type: 'saveStock', ...scope, revision: 0, purchased: [],
      pantry: [{ ingredient: 'tomate', quantity: 25, unit: 'g' }] })
    expect((await read('juan')).combined).toBeDefined()
    await call('ana', { type: 'changeFood', ...scope, revision: 1,
      change: { type: 'portions', portions: 2 } })
    for (const name of ['ana', 'juan']) expect(await read(name)).toEqual({ revision: 2, share: null })
  })

  it('empieza sin compartir y devuelve solo la propuesta propia hasta que todos aceptan el grupo exacto', async () => {
    const { read, publish, join, cook, ana, juan, b } = await setup()
    await join('luz')
    const luz = await cook('luz')
    expect(await read('ana')).toEqual(empty)
    const three = proposal(ana, juan, luz)
    expect(three.meals).toHaveLength(35)
    expect(await publish('ana', three)).toEqual({ revision: 1, share: three })
    expect(await read('juan')).toEqual(empty)
    await publish('juan', b)
    await publish('luz', proposal(luz, juan, ana))
    expect(await read('ana')).toEqual({ revision: 1, share: three })
    expect(await read('juan')).toEqual({ revision: 1, share: b })
    expect((await read('luz')).combined).toBeUndefined()
    const changed = proposal(juan, luz, ana)
    expect(await publish('juan', changed, 1)).toEqual({ revision: 2, share: changed })
    for (const name of ['ana', 'juan', 'luz']) {
      expect((await read(name)).combined?.cooking).toMatchObject([
        { ...dinner, portions: 3.5 }, { ...tuesday, portions: 3.5 },
      ])
    }
  })

  it('combina porciones y compras sin entregar restricciones, platos privados o identificadores ajenos', async () => {
    const { read, authorize, call, a, b, ana, juan } = await setup()
    b.professionalAvoid = ['leche']
    b.intolerances = ['nueces']
    b.exclusions = [{ kind: 'dish', name: 'Yautía con tomate', from: monday, duration: 'permanent' }]
    await authorize()
    const own = await read('ana')
    const other = await read('juan')
    expect(own.share).toEqual(a)
    expect(other.share).toEqual(b)
    const result = own.combined!
    expect(Object.keys(result).sort()).toEqual(['cooking', 'monday', 'personal', 'shopping'])
    expect(result.monday).toBe(monday)
    expect(result.cooking).toMatchObject([
      { ...dinner, title: 'Pasta con tomate', portions: 1.75, cooking: 'shared' },
      { ...tuesday, portions: 2.5, cooking: 'shared' },
    ])
    expect(result.cooking[0].ingredients).toContainEqual({ ingredient: 'albahaca', unit: 'g', quantity: 8.75 })
    expect(result.personal.flatMap(day => day.meals).map(meal => meal.id)).toEqual(a.meals.map(m => m.id))
    expect(result.personal[0].meals[4].portions).toBe(1)
    expect(other.combined!.personal[0].meals[4].portions).toBe(0.75)
    expect(other.combined!.cooking).toEqual(result.cooking)
    expect(other.combined!.shopping).toEqual(result.shopping)
    const json = JSON.stringify(result)
    expect(json).not.toContain(juan.id)
    expect(json).not.toMatch(/@|profileIds|allergies|professionalAvoid|intolerances|exclusions|Chía con mango|Yautía con tomate/)
    expect(JSON.stringify(other.combined)).not.toContain(ana.id)
    expect((await call('ana', { type: 'view' })).view.snapshot!.active).toEqual(ana.plan)
    expect((await call('juan', { type: 'view' })).view.snapshot!.active).toEqual(juan.plan)
  })

  it('descuenta una ausencia solo en ese turno y las existencias y compras solo en la consulta del titular', async () => {
    const { read, publish, authorize, b } = await setup()
    await authorize()
    const previous = (await read('ana')).combined!.shopping
    const amount = previous.general.find(item => item.ingredient === 'albahaca')!.quantity
    await publish('juan', { ...b, absences: [dinner] }, 1)
    const herb = { ingredient: 'albahaca', unit: 'g' as const, quantity: 1 }
    const stock = { pantry: [herb], purchased: [{ ...herb, quantity: amount - 1 }] }
    const combined = (await read('ana', stock)).combined!
    expect(combined.cooking).toMatchObject([{ ...tuesday, portions: 2.5 }])
    expect(combined.personal[0].meals[4]).toMatchObject({ title: 'Pasta con tomate', cooking: 'individual' })
    const line = combined.shopping.general.find(item => item.ingredient === herb.ingredient)
    expect(line).toMatchObject({ quantity: amount - 3.75, covered: amount - 3.75, toBuy: 0 })
    expect(combined.shopping.freshWeeks[0].items).toContainEqual(line)
    expect(combined.shopping.leftovers).toEqual([{ ...herb, quantity: 3.75 }])
    const absent = (await read('juan')).combined!
    expect(absent.personal[0].meals.map(meal => meal.slot)).not.toContain('Cena')
    expect(absent.personal[1].meals).toHaveLength(5)
    expect(absent.shopping.leftovers).toEqual([])
    expect((await read('ana')).combined!.shopping).toEqual(absent.shopping)
    expect((await read('ana', stock)).combined).toEqual(combined)
  })

  it('usa la sustitución y la cantidad individual vigente sin alterar el plan aceptado', async () => {
    const { call, read, publish, authorize, a, ana } = await setup()
    await authorize()
    const before = (await read('ana')).combined!
    const updated = structuredClone(a)
    updated.meals[0].title = 'Avena con manzana'
    updated.meals[0].portions = 1.25
    await publish('ana', updated, 1)
    const after = (await read('ana')).combined!
    expect(after.personal[0].meals[0]).toMatchObject({ ...updated.meals[0], cooking: 'individual' })
    const quantity = (list: typeof before.shopping, name: string) =>
      list.general.find(item => item.ingredient === name)?.quantity ?? 0
    expect(quantity(after.shopping, 'casabe')).toBe(quantity(before.shopping, 'casabe') - 40)
    expect(quantity(after.shopping, 'avena')).toBe(quantity(before.shopping, 'avena') + 50)
    expect((await read('juan')).combined!.shopping).toEqual(after.shopping)
    expect((await call('ana', { type: 'view' })).view.snapshot!.active).toEqual(ana.plan)
  })

  it('resuelve una elección compartida distinta de la misma forma para ambos titulares', async () => {
    const { read, authorize, b } = await setup()
    b.meals[4].title = 'Guiso de lentejas'
    await authorize()
    const first = (await read('ana')).combined!
    const second = (await read('juan')).combined!
    const title = first.cooking[0].title
    expect(['Pasta con tomate', 'Guiso de lentejas']).toContain(title)
    expect(first.personal[0].meals[4].title).toBe(title)
    expect(second.personal[0].meals[4].title).toBe(title)
    expect(first.cooking).toEqual(second.cooking)
    expect(first.shopping).toEqual(second.shopping)
  })

  it('si no hay receta común cada persona ve únicamente su preparación separada', async () => {
    const { read, authorize, ana, a, b } = await setup()
    const main = ana.plan.days[0].meals[4]
    const recipes = [main, ...mealAlternatives(example, main)]
    function chooseOnly(share: KitchenShare, title: string) {
      share.shared = [dinner]
      share.exclusions = recipes.filter(recipe => recipe.title !== title).map(recipe => ({
        kind: 'dish', name: recipe.title, duration: 'week', from: monday,
      }))
      for (const [i, meal] of share.meals.entries()) {
        if (i % 5 === 2 || i % 5 === 4) meal.title = title
      }
    }
    chooseOnly(a, 'Pasta con tomate')
    chooseOnly(b, 'Guiso de lentejas')
    await authorize()
    const first = (await read('ana')).combined!
    const second = (await read('juan')).combined!
    expect(first.cooking).toMatchObject([{ ...dinner, cooking: 'separate', title: 'Pasta con tomate', portions: 1 }])
    expect(second.cooking).toMatchObject([{ ...dinner, cooking: 'separate', title: 'Guiso de lentejas', portions: 0.75 }])
    expect(JSON.stringify(first)).not.toContain('Guiso de lentejas')
    expect(JSON.stringify(second)).not.toContain('Pasta con tomate')
    expect(first.shopping).toEqual(second.shopping)
  })

  it('combina a cinco comensales pero solo revela la preparación de los turnos elegidos personalmente', async () => {
    const { read, join, cook, publish, ana, juan } = await setup()
    const names = ['ana', 'juan', 'sol', 'luz', 'mar']
    const people = [ana, juan]
    for (const name of names.slice(2)) {
      await join(name)
      people.push(await cook(name))
    }
    for (const [i, person] of people.entries()) {
      const share = proposal(person, ...people.filter(other => other !== person))
      if (i > 1) share.shared = [tuesday]
      if (i === 4) share.absences = [tuesday]
      await publish(names[i], share)
    }
    const main = (await read('ana')).combined!
    expect(main.cooking).toMatchObject([{ ...dinner, portions: 2.5 }, { ...tuesday, portions: 4.5 }])
    const partial = (await read('sol')).combined!
    expect(partial.cooking).toMatchObject([{ ...tuesday, portions: 4.5 }])
    expect(partial.personal[0].meals[4].cooking).toBe('individual')
    const absent = (await read('mar')).combined!
    expect(absent.cooking).toEqual([])
    expect(absent.personal.flatMap(day => day.meals)).toHaveLength(34)
    expect(absent.shopping).toEqual(main.shopping)
  })
})

describe('Validación y aislamiento de la cocina', () => {
  it('rechaza otras familias y hogares, grupos sin el titular, participantes repetidos y cuentas sin acceso', async () => {
    const { read, call, publish, join, cook, ana, juan, a, homes } = await setup()
    await join('sol', homes[1].id)
    await join('luz')
    const sol = await cook('sol')
    const luz = await cook('luz')
    const { invitationToken } = await call('ana', { type: 'invite', role: 'admin', email: email('eva') })
    await call('eva', { type: 'acceptInvite', token: invitationToken!, age: example.age })
    for (const who of ['eva', 'sin-cuenta']) {
      await expect(read(who)).rejects.toMatchObject({ status: 403 })
      await expect(publish(who, a)).rejects.toMatchObject({ status: 403 })
    }
    await call('eva', { type: 'createFamily', name: 'Pinos', household: 'Norte' })
    const eva = await cook('eva')
    for (const share of [
      proposal(ana, sol), proposal(ana, eva), { ...a, householdId: homes[1].id },
      { ...a, profileIds: [juan.id, luz.id] }, { ...a, profileIds: [ana.id, 'inexistente'] },
      { ...a, profileIds: [ana.id, juan.id, juan.id] },
    ]) {
      await expect(publish('ana', share)).rejects.toBeInstanceOf(Denied)
    }
    for (const name of ['ana', 'juan', 'luz', 'sol', 'eva']) expect(await read(name)).toEqual(empty)
  })

  it('no mezcla semanas distintas ni acepta una referencia obsoleta al plan', async () => {
    const { read, publish, join, cook, ana, a } = await setup()
    await join('luz')
    const luz = await cook('luz', 1, Date.UTC(2027, 0, 6, 12))
    expect(luz.plan.monday).not.toBe(monday)
    await expect(publish('ana', { ...a, monday: luz.plan.monday })).rejects.toMatchObject({ status: 400 })
    await expect(publish('ana', { ...a, planRevision: a.planRevision + 1 })).rejects.toMatchObject({ status: 409 })
    await publish('ana', proposal(ana, luz))
    await publish('luz', proposal(luz, ana))
    expect((await read('ana')).combined).toBeUndefined()
    expect((await read('luz')).combined).toBeUndefined()
  })

  it('exige los 35 IDs propios con platos compatibles y turnos válidos sin perder la autorización anterior', async () => {
    const { read, publish, a, b } = await setup()
    await publish('ana', a)
    const first = a.meals[0]
    const rest = a.meals.slice(1)
    const changes: Partial<KitchenShare>[] = [
      { meals: rest }, { meals: [first, ...a.meals] }, { meals: [rest[0], ...rest] },
      { meals: b.meals }, { meals: [{ ...first, id: b.meals[0].id }, ...rest] },
      { meals: [{ ...first, title: 'Pasta con tomate' }, ...rest] },
      { meals: [{ ...first, portions: 0 }, ...rest] }, { portions: -1 },
      { profileIds: [a.profileIds[0]] }, { profileIds: [...a.profileIds, 'a', 'b', 'c', 'd'] },
      { shared: [dinner, dinner] }, { absences: [tuesday, tuesday] },
      { absences: [{ ...dinner, date: '2027-01-04' }] }, { shared: [{ ...dinner, slot: 'Otro turno' }] },
      { intolerances: ['casabe'] }, { professionalAvoid: ['ingrediente fuera del catálogo'] },
    ]
    for (const patch of changes) {
      await expect(publish('ana', { ...a, ...patch }, 1), JSON.stringify(patch)).rejects.toBeInstanceOf(Denied)
    }
    expect(await read('ana')).toEqual({ revision: 1, share: a })
  })

  it('no admite campos para suplantar a un perfil, alterar ingredientes ni autorizar en nombre de otra persona', async () => {
    const { a, juan } = await setup()
    const share = { type: 'shareKitchen', revision: 0, share: a }
    for (const command of [
      { type: 'kitchen', profileId: juan.id }, { type: 'kitchen', householdId: a.householdId },
      { ...share, profileId: juan.id }, { ...share, revision: -1 }, { ...share, revision: 0.5 },
      { ...share, share: { ...a, authorized: true } },
      { ...share, share: { ...a, absences: [{ ...dinner, profileId: juan.id }] } },
      { ...share, share: { ...a, meals: [{ ...a.meals[0], ingredients: ['casabe'] }, ...a.meals.slice(1)] } },
    ]) {
      expect(() => parseCommand(JSON.stringify(command))).toThrow(Denied)
    }
  })
})

describe('Retirada, traslado y baja de participantes', () => {
  it('no reactiva una propuesta pendiente si la persona invitada cambia de hogar antes de aceptarla', async () => {
    const { read, publish, move, juan, homes, a, b } = await setup()
    await publish('ana', a)
    const initial = await read('juan')
    expect(initial).toEqual(empty)
    await move(juan.id, homes[1].id)
    await move(juan.id, homes[0].id)
    const current = await read('juan')
    expect(current.share).toBeNull()
    expect((await read('ana')).share).toBeNull()
    await publish('juan', b, current.revision)
    expect((await read('juan')).combined).toBeUndefined()
    await expect(publish('ana', a, 0)).rejects.toMatchObject({ status: 409 })
  })

  it('retira solo el permiso propio, deja de proyectar para ambos y exige otra autorización vigente', async () => {
    const { read, authorize, publish, a, b } = await setup()
    await authorize()
    expect((await read('ana')).combined).toBeDefined()
    const revoked = await publish('juan', null, 1)
    expect(revoked).toEqual({ revision: 2, share: null })
    expect(await publish('juan', null, 1)).toEqual(revoked)
    expect(await read('juan')).toEqual(revoked)
    expect(await read('ana')).toEqual({ revision: 1, share: a })
    await expect(publish('juan', b, 0)).rejects.toMatchObject({ status: 409 })
    await expect(publish('juan', b, 1)).rejects.toMatchObject({ status: 409 })
    expect(await publish('juan', b, 2)).toEqual({ revision: 3, share: b })
    expect((await read('ana')).combined).toBeDefined()
    await expect(publish('juan', null, 1)).rejects.toMatchObject({ status: 409 })
  })

  it('mover de ida y vuelta invalida ambos acuerdos sin cambiar la compra de los demás', async () => {
    const { read, authorize, publish, move, juan, homes, a, b, join, cook } = await setup()
    await join('luz')
    await join('mar')
    const luz = await cook('luz')
    const mar = await cook('mar')
    await publish('luz', proposal(luz, mar))
    await publish('mar', proposal(mar, luz))
    const independent = await read('luz')
    expect(independent.combined).toBeDefined()
    await authorize()
    await move(juan.id, homes[0].id)
    expect((await read('ana')).combined).toBeDefined()
    await move(juan.id, homes[1].id)
    expect(await read('ana')).toEqual({ revision: 2, share: null })
    expect((await read('juan')).share).toBeNull()
    await expect(publish('juan', b, 2)).rejects.toMatchObject({ status: 403 })
    await move(juan.id, homes[0].id)
    const anaState = await read('ana')
    const juanState = await read('juan')
    expect(anaState.share).toBeNull()
    expect(juanState.share).toBeNull()
    await expect(publish('ana', a, 0)).rejects.toMatchObject({ status: 409 })
    await expect(publish('juan', b, 0)).rejects.toMatchObject({ status: 409 })
    await publish('ana', a, anaState.revision)
    expect((await read('ana')).combined).toBeUndefined()
    await publish('juan', b, juanState.revision)
    expect((await read('ana')).combined).toBeDefined()
    expect(await read('luz')).toEqual(independent)
  })

  it('al salir y regresar al mismo perfil no recupera el consentimiento ni acepta un envío anterior', async () => {
    const { read, call, join, authorize, publish, juan, b } = await setup()
    await authorize()
    await call('juan', { type: 'leave', confirm: true })
    await expect(read('juan')).rejects.toMatchObject({ status: 403 })
    await expect(publish('juan', b, 1)).rejects.toMatchObject({ status: 403 })
    expect((await read('ana')).share).toBeNull()
    expect((await call('juan', { type: 'export' })).exported).not.toHaveProperty('kitchenShare')
    expect((await join('juan')).snapshot!.profile.id).toBe(juan.id)
    expect(await read('juan')).toEqual({ revision: 2, share: null })
    await expect(publish('juan', b, 0)).rejects.toMatchObject({ status: 409 })
    expect((await read('ana')).combined).toBeUndefined()
  })

  it('exporta únicamente la propuesta propia y el borrado retira todas las referencias al perfil eliminado', async () => {
    const { read, call, join, publish, authorize, a, b, juan } = await setup()
    await authorize()
    const { exported } = await call('ana', { type: 'export' })
    expect(exported).toMatchObject({ kitchenShare: a })
    expect(JSON.stringify(exported)).not.toContain(b.meals[0].id)
    expect(exported).not.toHaveProperty('combined')
    await call('juan', { type: 'delete', confirm: true })
    expect((await read('ana')).share).toBeNull()
    expect(JSON.stringify((await call('ana', { type: 'export' })).exported)).not.toContain(juan.id)
    await expect(read('juan')).rejects.toMatchObject({ status: 403 })
    expect((await join('juan')).snapshot!.profile.id).not.toBe(juan.id)
    expect(await read('juan')).toEqual(empty)
    await expect(publish('juan', b)).rejects.toBeInstanceOf(Denied)
  })
})

describe('Reintentos y concurrencia de cocina', () => {
  it('dos confirmaciones idénticas y un reintento tras perder la respuesta reservan una sola revisión', async () => {
    const { read, publish, a, b } = await setup()
    const [left, right] = await Promise.all([publish('ana', a), publish('ana', structuredClone(a))])
    expect(left).toEqual({ revision: 1, share: a })
    expect(right).toEqual(left)
    const lost = publish('juan', b).then(() => { throw new Error('Respuesta perdida') })
    await expect(lost).rejects.toThrow('Respuesta perdida')
    const before = await read('ana')
    expect(await publish('juan', structuredClone(b))).toEqual({ revision: 1, share: b })
    expect(await read('ana')).toEqual(before)
    expect((await read('juan')).revision).toBe(1)
  })

  it('solo una de dos modificaciones incompatibles sobre la misma revisión queda vigente', async () => {
    const { read, publish, authorize, a } = await setup()
    await authorize()
    const options = [{ ...a, shared: [dinner] }, { ...a, shared: [tuesday] }]
    const results = await Promise.allSettled(options.map(share => publish('ana', share, 1)))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { status: 409 } })
    const winner = options[results.findIndex(result => result.status === 'fulfilled')]
    const current = await read('ana')
    expect(current).toMatchObject({ revision: 2, share: winner })
    expect(current.combined?.cooking).toMatchObject(winner.shared)
    expect((await read('juan')).combined?.cooking).toEqual(current.combined!.cooking)
    expect(await publish('ana', winner, 1)).toEqual({ revision: 2, share: winner })
  })

  it('un traslado simultáneo a la edición no deja un permiso válido en el hogar anterior', async () => {
    const { read, authorize, publish, move, b, juan, homes } = await setup()
    await authorize()
    const update = { ...b, absences: [dinner] }
    const [write, moved] = await Promise.allSettled([publish('juan', update, 1), move(juan.id, homes[1].id)])
    expect(moved.status).toBe('fulfilled')
    if (write.status === 'rejected') expect(write.reason).toBeInstanceOf(Denied)
    for (const name of ['ana', 'juan']) {
      const current = await read(name)
      expect(current.share).toBeNull()
      expect(current.combined).toBeUndefined()
    }
    await move(juan.id, homes[0].id)
    await expect(publish('juan', update, 1)).rejects.toMatchObject({ status: 409 })
  })
})
