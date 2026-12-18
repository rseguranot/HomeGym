import { expect, it } from 'vitest'
import { memoryStore } from '../../server/store'
import { labExecute, labCoach, labOwner } from '../../server/lab-coach'
import { familyKey, type Family } from '../../server/accounts/model'
import { coachBudget } from '../../src/coach'
import { labProfiles } from '../../src/contracts/lab'
import type { AccountCommand } from '../../src/contracts/accounts'
import type { CoachCommand } from '../../src/contracts/coach'
import type { Access, Store } from '../../server/port'
import { example } from '../domain/example'

const now = Date.UTC(2026, 11, 14, 15)
const access = { identity: labOwner, ownerSub: labOwner.sub, allowTeens: true, now }
const question = JSON.stringify({ type: 'ask', id: 'consulta_01', text: '¿Qué toca hoy?' })
const change = {
  type: 'setBudget', period: '2026-12', global: 2000, family: 500, expectedGlobal: 2000, expectedFamily: 1000,
} as const
const status = { type: 'status' } as const

async function invite(store: Store, role: 'member' | 'admin') {
  const identity = labProfiles[role === 'member' ? 1 : 2]
  const guest = { ...access, identity }
  const invitation = await store.run(tx => labExecute(tx, access, { type: 'invite', email: identity.email, role }))
  const send = (command: AccountCommand) => store.run(tx => labExecute(tx, guest, command))
  const accepted = await send({ type: 'acceptInvite', token: invitation.invitationToken!, age: example.age! })
  const group = role === 'member' ? accepted : await send({ type: 'createFamily', name: 'Otro', household: 'Sur' })
  const draft = await send({
    type: 'planner', revision: group.view.snapshot!.revision, action: { type: 'generate', answers: example },
  })
  await send({ type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' } })
  return { guest, familyId: group.view.family!.id }
}

async function setup() {
  const store = memoryStore()
  const send = (command: AccountCommand) => store.run((tx) => labExecute(tx, access, command))
  const created = await send({ type: 'createFamily', name: 'Demo', household: 'Centro' })
  const familyId = created.view.family!.id
  const draft = await send({
    type: 'planner',
    revision: created.view.snapshot!.revision,
    action: { type: 'generate', answers: example },
  })
  await send({
    type: 'planner',
    revision: draft.view.snapshot!.revision,
    action: { type: 'accept' },
  })
  const usage = () => coachBudget(store, () => now).usage(access, familyId)
  const coach = (cmd: CoachCommand, actor: Access = access) =>
    labCoach(store, actor, JSON.stringify(cmd), () => true)
  return { store, familyId, usage, coach }
}

it('cobra una sola vez con las políticas del laboratorio y rechaza la suplantación', async () => {
  const { store, usage } = await setup()
  const send = () => labCoach(store, access, question, () => true)
  const pair = await Promise.all([send(), send()])
  expect(pair.filter((x) => x.repeated)).toHaveLength(1)
  await expect(
    labCoach(store, { ...access, identity: labProfiles[1] }, question, () => true),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    labCoach(store, access, '{"type":"status","familyId":"otra"}', () => true),
  ).rejects.toMatchObject({ status: 400 })
  expect(await usage()).toMatchObject({
    global: { spent: 100, limit: 2000 },
    family: { spent: 100, limit: 1000 },
  })
})

it('si se cierra la sesión durante la consulta no persiste ningún cargo', async () => {
  const { store, usage } = await setup()
  let checks = 0
  await expect(labCoach(store, access, question, () => ++checks < 3)).rejects.toMatchObject({
    status: 401,
  })
  expect(await usage()).toMatchObject({ global: { spent: 0 }, family: { spent: 0 } })
})

it('revalida la pertenencia al grupo antes de autorizar la transacción', async () => {
  const { store, familyId, usage } = await setup()
  let runs = 0
  const changed: Store = {
    run: async (fn) => {
      if (++runs === 2)
        await store.run(async (tx) => {
          const key = familyKey(familyId)
          const family = await tx.get<Family>(key)
          tx.put(key, { ...family, members: [] })
        })
      return store.run(fn)
    },
  }
  await expect(labCoach(changed, access, question, () => true)).rejects.toMatchObject({
    status: 403,
  })
  expect(await usage()).toMatchObject({ global: { spent: 0 }, family: { spent: 0 } })
})

it('reserva la lectura y edición de límites al propietario y exige que la familia exista', async () => {
  const { store, coach, usage } = await setup()
  const { guest: member } = await invite(store, 'member')
  const { guest: admin, familyId: other } = await invite(store, 'admin')
  const empty = { held: 0, spent: 0, threshold: null }
  expect((await coach(status)).budget).toEqual({
    period: '2026-12',
    global: { ...empty, limit: 2000, available: 2000 },
    family: { ...empty, limit: 1000, available: 1000 },
  })
  for (const actor of [member, admin]) {
    expect(await coach(status, actor)).not.toHaveProperty('budget')
    await expect(coach(change, actor)).rejects.toMatchObject({ status: 403 })
    await expect(coach({ ...change, familyId: other }, actor)).rejects.toMatchObject({ status: 403 })
    await expect(coach({ type: 'budgetStatus', familyId: other }, actor)).rejects.toMatchObject({ status: 403 })
    // La cuenta propietaria ya está asociada al laboratorio. Cambiar la configuración entra en conflicto.
    await expect(coach(change, { ...actor, ownerSub: actor.identity.sub })).rejects.toMatchObject({ status: 409 })
  }
  const missing = '00000000-0000-4000-8000-000000000001'
  await expect(coach({ ...change, familyId: missing })).rejects.toMatchObject({ status: 404 })
  await expect(coach({ type: 'budgetStatus', familyId: missing })).rejects.toMatchObject({ status: 404 })
  expect(await usage()).toMatchObject({ global: { limit: 2000 }, family: { limit: 1000 } })
  await coach(change)
  expect((await coachBudget(store, () => now).usage(access, other)).family.limit).toBe(1000)
  expect(await coach({ type: 'ask', id: 'miembro_1', text: '¿Qué toca hoy?' }, member)).not.toHaveProperty('budget')
  expect((await coach(status)).budget?.family.spent).toBe(100)
})

it('el propietario ajusta otra familia y las consultas simultáneas respetan ambos límites', async () => {
  const { store, coach, familyId, usage } = await setup()
  const { guest: member } = await invite(store, 'member')
  const { guest: admin, familyId: other } = await invite(store, 'admin')
  const read = (id: string) => coach({ type: 'budgetStatus', familyId: id })
  const ask = (actor: Access, id: string) => coach({ type: 'ask', id, text: '¿Qué toca hoy?' }, actor)

  const before = await read(other)
  expect(before.budgetFamilyId).toBe(other)
  const empty = { limit: 1000, spent: 0, held: 0, available: 1000, threshold: null }
  expect(before.budgetFamilies).toEqual([
    { id: familyId, name: 'Demo', balance: empty }, { id: other, name: 'Otro', balance: empty },
  ])
  expect(before.budget).toMatchObject({ global: { limit: 2000, spent: 0 }, family: { limit: 1000, spent: 0 } })
  const remember = { type: 'remember', revision: 0, scope: 'profile' } as const
  await coach({ ...remember, text: 'Prefiero explicaciones breves.' })
  await coach({ ...remember, text: 'Prefiero entrenar en silencio.' }, admin)
  await coach({ ...change, family: 100, global: 300 })
  await coach({ ...change, familyId: other, family: 200, global: 300, expectedGlobal: 300 })
  expect((await read(familyId)).budget?.family.limit).toBe(100)
  expect((await read(other)).budget?.family.limit).toBe(200)

  const [own, sameFamily, otherFamily] = await Promise.allSettled([
    ask(access, 'cuota_propietario'), ask(member, 'cuota_integrante'), ask(admin, 'cuota_otra_familia'),
  ])
  expect([own.status, sameFamily.status].sort()).toEqual(['fulfilled', 'rejected'])
  const denied = own.status === 'rejected' ? own : sameFamily
  expect(denied).toMatchObject({ status: 'rejected', reason: { status: 429 } })
  expect(otherFamily.status).toBe('fulfilled')
  if (otherFamily.status === 'fulfilled') {
    expect(otherFamily.value).not.toHaveProperty('budget')
    expect(otherFamily.value).not.toHaveProperty('budgetFamilies')
  }
  expect(await usage()).toMatchObject({ global: { spent: 200, held: 0 }, family: { spent: 100, held: 0, available: 0 } })
  const otherStatus = await read(other)
  expect(otherStatus.available).toBe(false)
  expect(otherStatus.memory.entries.map(entry => entry.text)).toEqual(['Prefiero explicaciones breves.'])
  expect(otherStatus.budget?.family).toMatchObject({ spent: 100, held: 0, available: 100 })
  expect(otherStatus.budgetFamilies).toEqual([
    { id: familyId, name: 'Demo', balance: { limit: 100, spent: 100, held: 0, available: 0, threshold: 100 } },
    { id: other, name: 'Otro', balance: otherStatus.budget?.family },
  ])
  const ownStatus = await coach(status)
  expect(ownStatus.available).toBe(false)
  expect(ownStatus.budget?.family).toEqual(otherStatus.budgetFamilies?.[0]?.balance)
  expect(ownStatus).not.toHaveProperty('budgetFamilies')
  expect((await ask(admin, 'ultima_otra_familia')).available).toBe(false)
  expect((await read(other)).budget).toMatchObject({ global: { spent: 300, threshold: 100 }, family: { spent: 200, threshold: 100 } })
  await expect(ask(admin, 'global_agotado')).rejects.toMatchObject({ status: 429 })

  const view = await store.run(tx => labExecute(tx, member, { type: 'view' }))
  expect(view.view.snapshot?.active).toBeDefined()

  await store.run(tx => labExecute(tx, admin, { type: 'delete', confirm: true }))
  expect((await read(familyId)).budgetFamilies?.map(({ id, name }) => ({ id, name }))).toEqual([{ id: familyId, name: 'Demo' }])
  await expect(read(other)).rejects.toMatchObject({ status: 404 })
})

it('el 80 % avisa, el 100 % pausa en su ámbito y ampliar el límite conserva los cargos', async () => {
  const { store, coach, familyId } = await setup()
  const { guest: member } = await invite(store, 'member')
  const { guest: admin } = await invite(store, 'admin')
  const ask = (i: number, actor = access) =>
    coach({ type: 'ask', id: 'pregunta_' + i, text: '¿Qué toca hoy?' }, actor)
  await coach(change)
  for (let i = 1; i <= 3; i++) expect((await ask(i)).budget?.family.threshold).toBeNull()
  const warning = await ask(4)
  expect(warning.available).toBe(true)
  expect(warning.budget?.family).toEqual({ limit: 500, available: 100, spent: 400, held: 0, threshold: 80 })
  expect(warning.budget?.global.threshold).toBeNull()
  expect((await ask(4)).budget).toEqual(warning.budget)
  const last = await ask(5)
  expect(last.available).toBe(false)
  expect(last.budget?.family.threshold).toBe(100)
  expect((await coach(status, member)).available).toBe(false)
  await expect(ask(6, member)).rejects.toMatchObject({ status: 429 })
  expect((await coach(status, admin)).available).toBe(true)
  const next = { ...change, expectedFamily: 500, global: 500, family: 1000 }
  const paused = await coach(next)
  expect(paused.budget?.family).toMatchObject({ spent: 500, available: 500, threshold: null })
  expect(paused.budget?.global.threshold).toBe(100)
  await expect(ask(7, admin)).rejects.toMatchObject({ status: 429 })
  expect((await coach({ type: 'remember', text: 'Sé breve', scope: 'profile', revision: 0 })).memory.entries).toHaveLength(1)
  const blocked = await coach({ ...change, expectedGlobal: 500, family: 0 })
  expect(blocked.available).toBe(false)
  expect(blocked.budget?.family).toMatchObject({ limit: 0, spent: 500, available: 0, threshold: null })
  expect((await ask(8, admin)).available).toBe(true)
  const resumed = await coach({ ...change, expectedFamily: 0, family: 1000 })
  expect(resumed.available).toBe(true)
  expect(resumed.budget).toMatchObject({ global: { spent: 600 }, family: { spent: 500 } })
  const alerts = await coachBudget(store, () => now).takeAlerts(access, familyId)
  expect(alerts.map(item => item.scope)).toEqual(['global', { familyId }])
})

it('conserva los dos límites juntos ante ediciones simultáneas y rechaza el formulario del mes anterior', async () => {
  const { coach, usage } = await setup()
  const pair = await Promise.allSettled([
    coach({ ...change, global: 1500, family: 400 }),
    coach({ ...change, global: 1700, family: 800 }),
  ])
  expect(pair.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(pair).toContainEqual({ status: 'rejected', reason: expect.objectContaining({ status: 409 }) })
  const { global, family } = await usage()
  expect([[1500, 400], [1700, 800]]).toContainEqual([global.limit, family.limit])
  const january = { ...access, now: Date.UTC(2027, 0, 1) }
  await expect(coach({ ...change, expectedGlobal: global.limit, expectedFamily: family.limit }, january))
    .rejects.toMatchObject({ status: 409 })
  expect((await coach(status, january)).budget).toMatchObject({
    period: '2027-01', global: { limit: global.limit, spent: 0 }, family: { limit: family.limit, spent: 0 },
  })
})

it('no cambia ningún límite si vence la sesión al guardar', async () => {
  const { store, usage } = await setup()
  let checks = 0
  await expect(labCoach(store, access, JSON.stringify({ ...change, global: 0 }), () => ++checks < 3))
    .rejects.toMatchObject({ status: 401 })
  expect(await usage()).toMatchObject({ global: { limit: 2000 }, family: { limit: 1000 } })
})
