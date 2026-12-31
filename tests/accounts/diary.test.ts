import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { loadDiary } from '../../server/accounts/diary'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { Identity } from '../../src/contracts/accounts'
import { emptyDiary, type ConfirmedMeal } from '../../src/food/diary'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const member = { sub: 'miembro', name: 'Luis', email: 'luis@example.test' }
const now = Date.parse('2026-12-17T14:00:00-04:00')
type Meal = Omit<ConfirmedMeal, 'profileId'>
const breakfast: Meal = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', date: '2026-12-17', slot: 'Desayuno',
  source: 'text', title: 'Huevo hervido', portions: 1, estimatedKcal: 80, ingredientsVerified: true,
  ingredients: [{ ingredient: 'huevo', quantity: 1, unit: 'unidad' }],
}
const lunch: Meal = {
  ...breakfast, id: 'bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb', slot: 'Almuerzo',
  title: 'Arroz blanco', estimatedKcal: 130, ingredients: [{ ingredient: 'arroz', quantity: 100, unit: 'g' }],
}
const save = (revision: number, meal: Meal, mode: 'add' | 'edit' = 'add') =>
  ({ type: 'saveMeal', revision, mode, confirmed: true, meal })
const remove = (revision: number, mealId: string) => ({ type: 'removeMeal', revision, mealId })

async function setup(allergies = example.allergies) {
  const store = memoryStore()
  async function send(identity: Identity, body: unknown) {
    const cmd = parseCommand(JSON.stringify(body))
    return store.run(tx => execute(tx, { identity, ownerSub: owner.sub, allowTeens: false, now }, cmd))
  }
  async function activate(identity: Identity) {
    const draft = await send(identity, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: { ...example, allergies } },
    })
    const { view } = await send(identity, {
      type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
    })
    return view.snapshot!.active!.profileId
  }
  async function join() {
    const invite = await send(owner, { type: 'invite', role: 'member', email: member.email })
    await send(member, { type: 'acceptInvite', token: invite.invitationToken, age: example.age })
    return activate(member)
  }
  await send(owner, { type: 'createFamily', name: 'Caobas', household: 'Casa' })
  const ownerId = await activate(owner)
  const memberId = await join()
  const read = async (who: Identity) => (await send(who, { type: 'readDiary' })).diary
  const download = async (who: Identity) => (await send(who, { type: 'export' })).exported
  const stored = () => store.run(tx => loadDiary(tx, memberId))
  return { send, read, download, join, stored, ownerId, memberId }
}

describe('Diario privado de comidas de la cuenta', () => {
  it('aísla el mismo ID de comida entre dos perfiles y sus exportaciones dentro de una familia', async () => {
    const { send, read, download, ownerId, memberId } = await setup()
    const board = await send(owner, { type: 'familyBoard' })
    const other = { ...lunch, id: breakfast.id }
    const first = { profileId: ownerId, revision: 1, entries: [{ ...breakfast, profileId: ownerId }] }
    const second = { profileId: memberId, revision: 1, entries: [{ ...other, profileId: memberId }] }
    expect(await read(owner)).toEqual(emptyDiary(ownerId))
    expect((await send(owner, save(0, breakfast))).diary).toEqual(first)
    expect(await read(member)).toEqual(emptyDiary(memberId))
    expect(await download(member)).not.toHaveProperty('diary')
    expect((await send(member, save(0, other))).diary).toEqual(second)
    expect(await read(owner)).toEqual(first)
    expect(await read(member)).toEqual(second)
    expect(await download(owner)).toHaveProperty('diary', first)
    expect(await download(member)).toHaveProperty('diary', second)
    expect(await send(owner, { type: 'familyBoard' })).toEqual(board)
    await send(owner, remove(1, breakfast.id))
    expect(await read(member)).toEqual(second)
  })

  it('comprueba el ámbito de menú al borrar aunque la revisión del diario siga vigente', async () => {
    const { send, read } = await setup()
    const before = (await send(owner, save(0, breakfast))).diary
    const { revision, householdId, monday, planRevision } = (await send(owner, { type: 'readFood' })).food!
    const foodScope = { revision, householdId, monday, planRevision }
    const command = { ...remove(1, breakfast.id), foodScope }
    for (const change of [{ revision: revision + 1 }, { householdId: 'otro' }, { planRevision: planRevision + 1 },
      { monday: '2026-12-21' }]) {
      await expect(send(owner, { ...command, foodScope: { ...foodScope, ...change } })).rejects.toMatchObject({ status: 409 })
    }
    await expect(send(owner, { ...command, foodScope: { ...foodScope, profileId: 'ajeno' } }))
      .rejects.toMatchObject({ status: 400 })
    expect(await read(owner)).toEqual(before)
    expect((await send(owner, command)).diary).toMatchObject({ entries: [], revision: 2 })
  })

  it('rechaza un titular externo en el comando o la comida y exige confirmación explícita', async () => {
    const { send, read, ownerId, memberId } = await setup()
    const add = save(0, breakfast)
    for (const cmd of [{ type: 'readDiary' }, add, save(0, breakfast, 'edit'), remove(0, breakfast.id)]) {
      await expect(send(owner, { ...cmd, profileId: memberId })).rejects.toMatchObject({ status: 400 })
    }
    for (const extra of [
      { meal: { ...breakfast, profileId: memberId } }, { confirmed: false }, { confirmed: undefined },
      { meal: { ...breakfast, ingredientsVerified: false } }, { meal: { ...breakfast, portionUncertain: true } },
    ]) {
      await expect(send(owner, { ...add, ...extra })).rejects.toMatchObject({ status: 400 })
    }
    expect(await read(owner)).toEqual(emptyDiary(ownerId))
    expect(await read(member)).toEqual(emptyDiary(memberId))
  })

  it('confirma una sola vez el alta repetida y rechaza cambios enviados con la revisión vencida', async () => {
    const { send, read, ownerId } = await setup()
    const add = save(0, breakfast)
    const expected = { profileId: ownerId, revision: 1, entries: [{ ...breakfast, profileId: ownerId }] }
    const [first, retry] = await Promise.all([send(owner, add), send(owner, add)])
    expect(first.diary).toEqual(expected)
    expect(retry.diary).toEqual(expected)
    const changed = { ...breakfast, estimatedKcal: 95 }
    for (const cmd of [save(0, changed), save(0, lunch), save(0, changed, 'edit'), remove(0, breakfast.id)]) {
      await expect(send(owner, cmd)).rejects.toMatchObject({ status: 409 })
    }
    expect(await read(owner)).toEqual(expected)
  })

  it('corrige la porción sin duplicar el plato y borra solo la comida elegida', async () => {
    const { send, read, download, memberId } = await setup()
    await send(member, save(0, breakfast))
    await send(member, save(1, lunch))
    const edit = { ...breakfast, portions: 2, estimatedKcal: 160 }
    const edited = await send(member, save(2, edit, 'edit'))
    const remaining = { ...lunch, profileId: memberId }
    expect(edited.diary).toEqual({
      profileId: memberId, revision: 3, entries: [{ ...edit, profileId: memberId }, remaining],
    })
    await expect(send(member, save(0, breakfast))).rejects.toMatchObject({ status: 409 })
    expect(await read(member)).toEqual(edited.diary)
    expect(await download(member)).toHaveProperty('diary', edited.diary)
    await expect(send(member, remove(2, breakfast.id))).rejects.toMatchObject({ status: 409 })
    expect((await send(member, remove(3, breakfast.id))).diary)
      .toEqual({ profileId: memberId, revision: 4, entries: [remaining] })
    await send(member, remove(4, lunch.id))
    expect(await read(member)).toEqual({ ...emptyDiary(memberId), revision: 5 })
    expect(await download(member)).not.toHaveProperty('diary')
  })

  it('vuelve a comprobar alergias aunque el cliente declare verificados los ingredientes', async () => {
    const { send, read, ownerId } = await setup(['Huevo'])
    await expect(send(owner, save(0, breakfast))).rejects.toMatchObject({ status: 400 })
    expect(await read(owner)).toEqual(emptyDiary(ownerId))
  })

  it.each(['activa', 'inactiva'])('elimina solo el diario de la cuenta %s dada de baja', async status => {
    const { send, read, download, join, stored, memberId } = await setup()
    const own = (await send(owner, save(0, breakfast))).diary
    const saved = (await send(member, save(0, lunch))).diary
    if (status === 'inactiva') {
      await send(member, { type: 'leave', confirm: true })
      await expect(read(member)).rejects.toMatchObject({ status: 403 })
    }
    expect(await download(member)).toHaveProperty('diary', saved)
    expect(await stored()).toEqual(saved)
    expect((await send(member, { type: 'delete', confirm: true })).deletedProfileId).toBe(memberId)
    expect(await stored()).toEqual(emptyDiary(memberId))
    await expect(read(member)).rejects.toMatchObject({ status: 403 })
    await expect(download(member)).rejects.toMatchObject({ status: 403 })
    const newId = await join()
    expect(newId).not.toBe(memberId)
    expect(await read(member)).toEqual(emptyDiary(newId))
    expect(await read(owner)).toEqual(own)
    expect(await download(owner)).toHaveProperty('diary', own)
  })
})
