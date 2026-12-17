import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { accountKey, familyKey, type Account, type Family } from '../../server/accounts/model'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { AccountView, Identity } from '../../src/contracts/accounts'

const person = (name: string): Identity => ({ name, sub: 'login-' + name, email: name.toLowerCase() + '@example.test' })
const owner = person('Alex')
const admin = person('Ana')
const adult = person('Juan')
const teen = person('Luz')
const other = person('Mar')
const guest = person('Leo')
const transfer = (memberId: string) => ({ type: 'transferAdmin', memberId, confirm: true } as const)
const leave = { type: 'leave', confirm: true }
const erase = { type: 'delete', confirm: true }
const create = { type: 'createFamily', name: 'Robles', household: 'Norte' }
const profileId = (view: AccountView) => view.snapshot!.profile.id
const eligible = (view: AccountView) => view.family!.members.filter(m => m.canReceiveAdmin).map(m => m.id)

async function setup() {
  const store = memoryStore()
  async function post(identity: Identity, body: unknown) {
    const access = { identity, ownerSub: owner.sub, allowTeens: true, now: Date.UTC(2026, 11, 14, 12) }
    const cmd = parseCommand(JSON.stringify(body))
    return store.run(tx => execute(tx, access, cmd))
  }
  const view = async (who: Identity) => (await post(who, { type: 'view' })).view
  const invite = async (by: Identity, who: Identity, role: 'member' | 'admin' = 'member') =>
    (await post(by, { type: 'invite', email: who.email, role })).invitationToken!
  const accept = async (who: Identity, token: string, age = 25) =>
    (await post(who, { type: 'acceptInvite', token, age })).view
  const join = async (by: Identity, who: Identity, age = 25) => accept(who, await invite(by, who), age)
  const root = (await post(owner, { ...create, name: 'Pinos' })).view
  await accept(admin, await invite(owner, admin, 'admin'))
  const initial = (await post(admin, create)).view
  const adultId = profileId(await join(admin, adult, 18))
  const adminId = profileId(initial)
  const familyId = initial.family!.id
  const family = () => store.run(tx => tx.get<Family>(familyKey(familyId)))
  return { store, post, view, invite, accept, join, root, adultId, adminId, family, familyId }
}

describe('Transferencia de administración familiar', () => {
  it('solo muestra candidatos adultos al administrador de su grupo y nunca guarda la marca en la familia', async () => {
    const { view, join, adultId, family } = await setup()
    await join(admin, teen, 17)
    const secondId = profileId(await join(admin, other, 110))
    await join(owner, guest)
    const current = await view(admin)
    expect(eligible(current)).toEqual([adultId, secondId])
    for (const member of current.family!.members) {
      const { canReceiveAdmin, ...publicData } = member
      expect(Object.keys(publicData).sort()).toEqual(['householdId', 'id', 'name', 'role'])
      if (member.id === adultId || member.id === secondId) expect(canReceiveAdmin).toBe(true)
      else expect(member).not.toHaveProperty('canReceiveAdmin')
    }
    for (const who of [adult, teen, owner, guest]) {
      for (const member of (await view(who)).family!.members) expect(member).not.toHaveProperty('canReceiveAdmin')
    }
    expect(await family()).toEqual((await view(adult)).family)
  })

  it('exige confirmación literal, identificador válido y ningún permiso ni dato adicional del cliente', async () => {
    const { post, view, adultId } = await setup()
    const valid = transfer(adultId)
    expect(parseCommand(JSON.stringify(valid))).toEqual(valid)
    for (const patch of [
      { confirm: false }, { confirm: undefined }, { confirm: 1 }, { confirm: 'true' },
      { memberId: '' }, { memberId: undefined }, { memberId: 'x'.repeat(161) }, { memberId: 'otro grupo' },
      { role: 'owner' }, { familyId: 'otra' }, { age: 30 }, { canReceiveAdmin: true },
    ]) {
      await expect(post(admin, { ...valid, ...patch })).rejects.toMatchObject({ status: 400 })
    }
    expect((await view(admin)).role).toBe('admin')
    expect((await view(adult)).role).toBe('member')
  })

  it('rechaza autocesión, menores, otros grupos, inactivos, cuentas sin grupo y propietario global', async () => {
    const { post, join, invite, accept, view, root, adminId, adultId, family } = await setup()
    const teenId = profileId(await join(admin, teen, 17))
    const outsider = profileId(await join(owner, other))
    const pending = person('Sol')
    await accept(pending, await invite(owner, pending, 'admin'))
    const before = await family()
    for (const id of [adminId, teenId, outsider, profileId(root), 'desconocido']) {
      await expect(post(admin, transfer(id))).rejects.toMatchObject({ status: 403 })
    }
    for (const who of [owner, adult, teen, other, guest, pending]) {
      await expect(post(who, transfer(adultId))).rejects.toMatchObject({ status: 403 })
    }
    await expect(post(owner, transfer(outsider))).rejects.toMatchObject({ status: 403 })
    expect(await family()).toEqual(before)
    expect((await view(owner)).role).toBe('owner')
    expect((await view(owner)).family!.members[0]!.role).toBe('owner')
    await post(adult, leave)
    await expect(post(admin, transfer(adultId))).rejects.toMatchObject({ status: 403 })
    await expect(post(adult, transfer(teenId))).rejects.toMatchObject({ status: 403 })
    expect(eligible(await view(admin))).toEqual([])
    for (const cmd of [leave, erase]) await expect(post(admin, cmd)).rejects.toMatchObject({ status: 409 })
  })

  it('vuelve a comprobar la cuenta si la lista visible quedó desactualizada', async () => {
    const { store, post, view, adultId, root } = await setup()
    const key = accountKey(adultId)
    const account = (await store.run(tx => tx.get<Account>(key)))!
    expect(eligible(await view(admin))).toEqual([adultId])
    for (const patch of [
      { familyId: root.family!.id }, { role: 'admin' }, { status: 'inactive' },
      { snapshot: { ...account.snapshot, answers: {} } },
    ]) {
      await store.run(async tx => tx.put(key, { ...account, ...patch }))
      expect(eligible(await view(admin))).toEqual([])
      await expect(post(admin, transfer(adultId))).rejects.toMatchObject({ status: 403 })
    }
  })

  it('intercambia roles entre hogares incluso con cinco personas y permite salir y volver como miembro', async () => {
    const { post, view, join, invite, adultId, adminId, family, familyId } = await setup()
    await join(admin, teen, 15)
    await join(admin, other)
    await join(admin, guest)
    const added = await post(admin, { type: 'addHousehold', name: 'Sur' })
    const householdId = added.view.family!.households[1]!.id
    await post(admin, { type: 'move', memberId: adultId, householdId })
    const before = (await family())!
    const previous = await view(admin)
    const recipient = await view(adult)
    const { view: after } = await post(admin, transfer(adultId))
    expect(after).toMatchObject({ status: 'active', role: 'member', snapshot: previous.snapshot })
    expect(after.invitations).toBeUndefined()
    expect(after.family).toEqual({
      ...before,
      members: before.members.map(member => ({ ...member, role: member.id === adultId ? 'admin' : 'member' })),
    })
    expect(await family()).toEqual(after.family)
    const next = await view(adult)
    expect(next).toMatchObject({ role: 'admin', snapshot: recipient.snapshot, family: { id: familyId } })
    expect(eligible(next)).toContain(adminId)
    expect(next.invitations).toEqual([])
    expect(next.recoveries).toBeUndefined()
    await expect(post(adult, create)).rejects.toMatchObject({ status: 409 })
    await expect(invite(adult, person('Otra'), 'admin')).rejects.toMatchObject({ status: 403 })
    await expect(invite(admin, person('Otra'))).rejects.toMatchObject({ status: 403 })
    await expect(post(admin, { type: 'addHousehold', name: 'Oeste' })).rejects.toMatchObject({ status: 403 })
    await expect(post(admin, transfer(adultId))).rejects.toMatchObject({ status: 403 })
    for (const cmd of [leave, erase]) await expect(post(adult, cmd)).rejects.toMatchObject({ status: 409 })
    expect((await post(admin, leave)).view.status).toBe('inactive')
    expect((await view(adult)).family!.members).toHaveLength(4)
    const back = await join(adult, admin)
    expect(back).toMatchObject({ role: 'member', status: 'active', snapshot: previous.snapshot })
    await post(admin, erase)
    expect((await view(adult)).family!.members).toHaveLength(4)
    expect((await view(adult)).role).toBe('admin')
  })
})

describe('Invitaciones y atomicidad de la transferencia', () => {
  it('anula todos los enlaces anteriores aunque vuelva el mismo administrador y respeta las otras familias', async () => {
    const { post, view, adultId, adminId, invite, accept, join } = await setup()
    await join(admin, other)
    await post(other, leave)
    const old = await invite(admin, guest)
    const reentry = await invite(admin, other)
    const outside = person('Julia')
    const unrelated = await invite(owner, outside)
    await post(admin, transfer(adultId))
    expect((await view(adult)).invitations).toEqual([])
    await expect(accept(guest, old)).rejects.toMatchObject({ status: 403 })
    await expect(accept(other, reentry)).rejects.toMatchObject({ status: 403 })
    const replacement = await invite(adult, guest)
    await expect(accept(guest, old)).rejects.toMatchObject({ status: 403 })
    expect((await accept(guest, replacement)).status).toBe('active')
    const pending = await invite(adult, teen)
    await post(adult, transfer(adminId))
    await expect(accept(teen, pending, 17)).rejects.toMatchObject({ status: 403 })
    await expect(accept(other, reentry)).rejects.toMatchObject({ status: 403 })
    expect((await view(admin)).invitations).toEqual([])
    expect((await join(admin, other)).status).toBe('active')
    expect((await accept(outside, unrelated)).family!.id).toBe((await view(owner)).family!.id)
  })

  it('si la transacción se interrumpe, conserva los dos roles, la familia y las invitaciones', async () => {
    const { store, view, invite, accept, adultId, family } = await setup()
    const token = await invite(admin, guest)
    const before = await family()
    const previous = await view(admin)
    const access = { identity: admin, ownerSub: owner.sub, allowTeens: true, now: Date.UTC(2026, 11, 14, 12) }
    await expect(store.run(async tx => {
      await execute(tx, access, transfer(adultId))
      throw new Error('Transacción interrumpida')
    })).rejects.toThrow('Transacción interrumpida')
    expect(await family()).toEqual(before)
    expect(await view(admin)).toEqual(previous)
    expect((await view(adult)).role).toBe('member')
    expect((await accept(guest, token)).status).toBe('active')
  })

  it('dos transferencias simultáneas a distintos adultos dejan un único administrador', async () => {
    const { post, join, view, adultId, family } = await setup()
    const otherId = profileId(await join(admin, other))
    const results = await Promise.allSettled([post(admin, transfer(adultId)), post(admin, transfer(otherId))])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { status: 403 } })
    const winner = results[0].status === 'fulfilled' ? adult : other
    const loser = winner === adult ? other : adult
    const current = await view(winner)
    expect(current.role).toBe('admin')
    expect((await view(admin)).role).toBe('member')
    expect((await view(loser)).role).toBe('member')
    expect((await family())!.members.filter(m => m.role === 'admin')).toEqual([
      expect.objectContaining({ id: profileId(current) }),
    ])
  })

  it.each([leave, erase])('mantiene un responsable si el candidato solicita $type simultáneamente', async cmd => {
    const { post, view, adultId, adminId, family } = await setup()
    const results = await Promise.allSettled([post(admin, transfer(adultId)), post(adult, cmd)])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const transferred = results[0].status === 'fulfilled'
    const current = (await family())!
    expect(current.members.filter(m => m.role === 'admin')).toEqual([
      expect.objectContaining({ id: transferred ? adultId : adminId }),
    ])
    expect(current.members).toHaveLength(transferred ? 2 : 1)
    expect((await view(admin)).role).toBe(transferred ? 'member' : 'admin')
    if (transferred) expect((await view(adult)).role).toBe('admin')
    else expect((await view(adult)).status).toBe(cmd.type === 'leave' ? 'inactive' : 'invitedOnly')
  })

  it('una invitación emitida en paralelo por el administrador saliente nunca queda utilizable', async () => {
    const { post, invite, accept, adultId, view } = await setup()
    const [issue, change] = await Promise.allSettled([invite(admin, guest), post(admin, transfer(adultId))])
    expect(change.status).toBe('fulfilled')
    if (issue.status === 'fulfilled') await expect(accept(guest, issue.value)).rejects.toMatchObject({ status: 403 })
    else expect(issue.reason).toMatchObject({ status: 403 })
    expect((await view(adult)).invitations).toEqual([])
    const fresh = await invite(adult, guest)
    expect((await accept(guest, fresh)).role).toBe('member')
  })
})
