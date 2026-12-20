import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { exportFood } from '../../server/accounts/food'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { AccountFood, FoodCommand, Identity } from '../../src/contracts/accounts'
import { activeAgenda, type FoodChange } from '../../src/integration/food-plan'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const member = { sub: 'miembro', name: 'Luis', email: 'luis@example.test' }
const now = Date.parse('2026-12-30T14:00:00-04:00')
const nextMonday = '2027-01-04'
const portions = { type: 'portions', portions: 1.5 } as const
const rule = { kind: 'ingredient', name: 'tomate', from: '2026-12-28', duration: 'permanent' } as const
const pantry = [{ ingredient: 'arroz', quantity: 250, unit: 'g' }] as const
const purchased = [{ ingredient: 'huevo', quantity: 4, unit: 'unidad' }] as const

function scope({ revision, householdId, monday, planRevision }: AccountFood) {
  return { revision, householdId, monday, planRevision }
}
const change = (food: AccountFood, change: FoodChange) => ({ type: 'changeFood', ...scope(food), change } as const)
const stock = (food: AccountFood) => ({ type: 'saveStock', ...scope(food), pantry, purchased } as const)

async function setup() {
  const store = memoryStore()
  async function send(identity: Identity, body: unknown) {
    const cmd = parseCommand(JSON.stringify(body))
    return store.run(tx => execute(tx, { identity, ownerSub: owner.sub, allowTeens: false, now }, cmd))
  }
  async function activate(identity: Identity) {
    const draft = await send(identity, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: example },
    })
    return (await send(identity, {
      type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
    })).view
  }
  async function join() {
    const invite = await send(owner, { type: 'invite', role: 'member', email: member.email })
    await send(member, { type: 'acceptInvite', token: invite.invitationToken, age: example.age })
    return activate(member)
  }
  await send(owner, { type: 'createFamily', name: 'Caobas', household: 'Casa' })
  const first = await activate(owner)
  const second = await join()
  const food = async (who: Identity, cmd: FoodCommand = { type: 'readFood' }) => (await send(who, cmd)).food!
  const download = async (who: Identity) => (await send(who, { type: 'export' })).exported
  const stored = () => store.run(tx => exportFood(tx, second.snapshot!.profile.id))
  return { send, food, download, first, second, join, stored }
}

describe('Menú y despensa privados de la cuenta', () => {
  it('recupera las porciones, la exclusión, la despensa y las compras solo para el titular', async () => {
    const { send, food, download, first } = await setup()
    const agenda = activeAgenda({ mode: 'account', view: first })
    const { profileId, householdId, monday } = agenda
    const initial = await food(owner)
    const other = await food(member)
    expect(initial).toMatchObject({
      profileId, householdId, monday, planRevision: agenda.revision, revision: 0,
      settings: { period: { start: monday, days: 7 }, changes: {} }, exclusions: [], stock: { householdId },
    })
    expect(other.householdId).toBe(householdId)
    expect(await download(owner)).not.toHaveProperty('food')
    const base = await food(owner, change(initial, portions))
    const mealId = agenda.days[0].meals[0].id
    const adjusted = await food(owner, change(base, { type: 'portion', mealId, portions: 2 }))
    const excluded = await food(owner, change(adjusted, { type: 'exclude', rule }))
    const saved = await food(owner, stock(excluded))
    expect(saved).toMatchObject({
      revision: 4, settings: { portions: 1.5, changes: { [mealId]: { portions: 2 } } },
      exclusions: [rule], stock: { householdId, pantry, purchased },
    })
    expect(await food(owner)).toEqual(saved)
    expect(await download(owner)).toHaveProperty('food', saved)
    expect((await send(owner, { type: 'view' })).view.snapshot).toEqual(first.snapshot)
    expect(await food(member)).toEqual(other)
    expect(await download(member)).not.toHaveProperty('food')
    await food(member, change(other, { type: 'portions', portions: 3 }))
    expect(await food(owner)).toEqual(saved)
  })

  it('usa una revisión común para rechazar escrituras cruzadas del menú y la despensa', async () => {
    const { send, food } = await setup()
    const initial = await food(owner)
    const base = await food(owner, change(initial, portions))
    const configured = await food(owner, change(base, { type: 'exclude', rule }))
    await expect(send(owner, stock(base))).rejects.toMatchObject({ status: 409 })
    const current = await food(owner, stock(configured))
    await expect(send(owner, change(configured, { type: 'allow', rule }))).rejects.toMatchObject({ status: 409 })
    expect(current.revision).toBe(3)
    expect(await food(owner)).toEqual(current)
  })

  it('al avanzar de semana conserva la exclusión permanente y las existencias y rechaza la agenda anterior', async () => {
    const { send, food, first } = await setup()
    const base = await food(owner, change(await food(owner), portions))
    const mealId = first.snapshot!.active!.days[0].meals[0].id
    const adjusted = await food(owner, change(base, { type: 'portion', mealId, portions: 2 }))
    const excluded = await food(owner, change(adjusted, { type: 'exclude', rule }))
    const previous = await food(owner, stock(excluded))
    const { view } = await send(owner, {
      type: 'advanceWeek', revision: first.snapshot!.revision, monday: nextMonday, answers: example,
    })
    const current = await food(owner)
    expect(current).toMatchObject({
      monday: nextMonday, planRevision: view.snapshot!.active!.revision, revision: previous.revision,
      exclusions: [rule], stock: previous.stock,
    })
    expect(current.settings).toEqual({ period: { start: nextMonday, days: 7 }, changes: {} })
    for (const stale of [{ monday: previous.monday }, { planRevision: previous.planRevision }]) {
      await expect(send(owner, { ...change(current, portions), ...stale })).rejects.toMatchObject({ status: 409 })
      await expect(send(owner, { ...stock(current), ...stale })).rejects.toMatchObject({ status: 409 })
    }
    expect(await food(owner)).toEqual(current)
    const updated = await food(owner, change(current, portions))
    expect(updated.revision).toBe(previous.revision + 1)
    expect(await food(owner)).toEqual(updated)
  })

  it('al cambiar de hogar conserva la exclusión del perfil sin trasladar la despensa', async () => {
    const { send, food } = await setup()
    const base = await food(member, change(await food(member), portions))
    const excluded = await food(member, change(base, { type: 'exclude', rule }))
    const previous = await food(member, stock(excluded))
    const { view } = await send(owner, { type: 'addHousehold', name: 'Norte' })
    const householdId = view.family!.households.find(home => home.name === 'Norte')!.id
    await send(owner, { type: 'move', memberId: previous.profileId, householdId })
    const current = await food(member)
    expect(current.householdId).toBe(householdId)
    expect(current.exclusions).toEqual([rule])
    expect(current.stock).toEqual({ householdId })
    await expect(send(member, stock(previous))).rejects.toMatchObject({ status: 409 })
    expect(await food(member)).toEqual(current)
  })

  it.each([false, true])('una mudanza de ida y vuelta invalida las ediciones previas (menú guardado: %s)', async saved => {
    const { send, food, download } = await setup()
    const first = await food(member)
    let original = first
    if (saved) {
      const base = await food(member, change(first, portions))
      const extended = await food(member, change(base, { type: 'period', period: { start: base.monday, days: 14 } }))
      const adjusted = await food(member, change(extended, {
        type: 'portion', mealId: `${base.profileId}-${nextMonday}-m0`, portions: 2,
      }))
      original = await food(member, stock(adjusted))
    }
    const { view } = await send(owner, { type: 'addHousehold', name: 'Sur' })
    const otherHome = view.family!.households.find(home => home.name === 'Sur')!.id
    const move = (householdId: string) => send(owner, { type: 'move', memberId: original.profileId, householdId })
    await move(otherHome)
    const moved = await food(member)
    expect(moved.stock).toEqual({ householdId: otherHome })
    expect(moved.settings.changes).toEqual({})
    await move(original.householdId)

    await expect(send(member, change(original, portions))).rejects.toMatchObject({ status: 409 })
    await expect(send(member, stock(original))).rejects.toMatchObject({ status: 409 })
    const returned = await food(member)
    expect(returned.revision).toBe(original.revision + 2)
    expect(returned.stock).toEqual(original.stock)
    expect(returned.settings).toEqual(original.settings)
    if (!saved) expect(await download(member)).not.toHaveProperty('food')

    await move(original.householdId)
    expect(await food(member)).toEqual(returned)
    expect((await food(member, change(returned, portions))).revision).toBe(returned.revision + 1)
  })

  it('rechaza otro hogar y campos ajenos al comando, al cambio o a la lista de compras', async () => {
    const { send, food, second } = await setup()
    const base = await food(owner, change(await food(owner), portions))
    const profileId = second.snapshot!.profile.id
    const menu = change(base, portions)
    const save = stock(base)
    for (const cmd of [menu, save]) {
      await expect(send(owner, { ...cmd, householdId: 'otro-hogar' })).rejects.toMatchObject({ status: 409 })
    }
    for (const cmd of [
      { type: 'readFood', profileId }, { ...menu, profileId }, { ...save, profileIds: [profileId] },
      { ...menu, change: { ...portions, profileId } },
      { ...save, pantry: [{ ...pantry[0], profileId }] },
      { ...save, purchased: [{ ...purchased[0], unit: 'ml' }] },
    ]) {
      await expect(send(owner, cmd)).rejects.toMatchObject({ status: 400 })
    }
    expect(await food(owner)).toEqual(base)
  })

  it.each(['activa', 'inactiva'])('exporta y elimina solo los datos de la cuenta %s dada de baja', async status => {
    const { send, food, download, join, stored, second } = await setup()
    const own = await food(owner, change(await food(owner), portions))
    const base = await food(member, change(await food(member), { type: 'portions', portions: 2 }))
    const saved = await food(member, stock(base))
    expect(await stored()).toEqual(saved)
    if (status === 'inactiva') {
      await send(member, { type: 'leave', confirm: true })
      await expect(food(member)).rejects.toMatchObject({ status: 403 })
    }
    expect(await download(member)).toHaveProperty('food', saved)
    expect((await send(member, { type: 'delete', confirm: true })).deletedProfileId).toBe(second.snapshot!.profile.id)
    expect(await stored()).toBeUndefined()
    await expect(download(member)).rejects.toMatchObject({ status: 403 })
    await expect(food(member)).rejects.toMatchObject({ status: 403 })
    await join()
    expect((await food(member)).revision).toBe(0)
    expect(await download(member)).not.toHaveProperty('food')
    expect(await food(owner)).toEqual(own)
  })
})
