import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { execute } from '../../server/accounts'
import { Denied, type Access, type Store } from '../../server/port'
import { memoryStore, transactional } from '../../server/store'
import type { AccountCommand, Identity } from '../../src/contracts/accounts'
import { example } from '../domain/example'
import { coachMemory } from '../../src/coach/memory'

function person(name: string): Identity {
  return { name, sub: 'google-' + name, email: name.toLowerCase() + '@example.test' }
}

const owner = person('Alex')
const admin = person('Ana')
const member = person('Juan')
const other = person('Mar')
const replacement = person('Sol')
const now = Date.UTC(2026, 11, 16, 16)
const twoDays = 48 * 60 * 60 * 1000
const familyCommand = { type: 'createFamily', name: 'Grupo de prueba', household: 'Casa Norte' } as const
const leave = { type: 'leave', confirm: true } as const
const erase = { type: 'delete', confirm: true } as const
const save = { type: 'planner', revision: 0, action: { type: 'save', step: 2, answers: { gender: 'Masculino' } } } as const

function inspectedStore() {
  const rows = new Map<string, { pk: string, rev: string, value: unknown }>()
  let maxKeys = 0
  const store = transactional({
    async read(key) { return rows.get(key) },
    async commit(reads, writes) {
      maxKeys = Math.max(maxKeys, reads.size)
      expect(reads.size).toBeLessThanOrEqual(90)
      for (const [pk, value] of writes) {
        if (value === undefined) rows.delete(pk)
        else rows.set(pk, { pk, rev: String(rows.size), value })
      }
      return true
    },
  })
  return { store, rows, maxKeys: () => maxKeys }
}

function scenario(store: Store = memoryStore()) {
  const call = (identity: Identity, cmd: AccountCommand, options: Partial<Pick<Access, 'now' | 'allowTeens'>> = {}) =>
    store.run(tx => execute(tx, {
      identity, ownerSub: owner.sub, now, allowTeens: true, allowCrossAccountRecovery: true, ...options,
    }, cmd))
  const view = async (who: Identity) => (await call(who, { type: 'view' })).view
  const invite = async (issuer: Identity, guest: Identity, role: 'member' | 'admin' = 'member') =>
    (await call(issuer, { type: 'invite', email: guest.email, role })).invitationToken!
  const accept = (who: Identity, token: string, age = 25) => call(who, { type: 'acceptInvite', token, age })
  const addMember = async (who: Identity, by = owner, age = 25) =>
    (await accept(who, await invite(by, who), age)).view
  async function createAdmin() {
    await accept(admin, await invite(owner, admin, 'admin'))
    return (await call(admin, familyCommand)).view
  }
  async function request(previous: Identity, newcomer = replacement) {
    await call(newcomer, { type: 'requestRecovery', previousEmail: previous.email })
    return (await view(owner)).recoveries!.find(row => row.newEmail === newcomer.email)!.id
  }
  const approve = (id: string, by = owner) =>
    call(by, { type: 'approveRecovery', requestId: id, identityChecked: true })
  return { call, view, invite, accept, addMember, createAdmin, request, approve }
}

describe('Acceso y grupos privados', () => {
  it('bloquea recuperación cruzada antes de consultar cuentas o solicitudes sin habilitación', async () => {
    const tx = { get: vi.fn(), put: vi.fn(), remove: vi.fn() }
    const access = { ownerSub: owner.sub, now, allowTeens: true }
    await expect(execute(tx, { ...access, identity: replacement }, {
      type: 'requestRecovery', previousEmail: member.email,
    })).rejects.toMatchObject({ status: 403 })
    await expect(execute(tx, { ...access, identity: owner, allowCrossAccountRecovery: false }, {
      type: 'approveRecovery', requestId: 'solicitud', identityChecked: true,
    })).rejects.toMatchObject({ status: 403 })
    expect(tx.get).not.toHaveBeenCalled()
    expect(tx.put).not.toHaveBeenCalled()
    expect(tx.remove).not.toHaveBeenCalled()
  })

  it('exporta solo recuerdos propios vigentes, los conserva al salir y los purga al eliminar la cuenta', async () => {
    const store = memoryStore()
    const { call, addMember } = scenario(store)
    await call(owner, familyCommand)
    const view = await addMember(member)
    const book = coachMemory(store, {
      status: 'active', familyId: view.family!.id, snapshot: view.snapshot!,
    }, 'America/La_Paz', () => now)
    await book.add(0, 'Prefiero entrenar temprano', 'profile')
    await book.add(1, 'Hoy entreno en casa', 'today')
    expect((await call(owner, { type: 'export' })).exported).not.toHaveProperty('memories')
    expect((await call(member, { type: 'export' })).exported).toMatchObject({
      memories: [{ scope: 'profile' }, { scope: 'today' }],
    })
    await call(member, leave)
    const archived = await call(member, { type: 'export' }, { now: now + twoDays })
    expect(archived.exported).toMatchObject({ memories: [{ text: 'Prefiero entrenar temprano' }] })
    await call(member, erase, { now: now + twoDays })
    expect((await book.view()).entries).toEqual([])
  })
  it('impide crear otro propietario si cambia la configuración de un almacén ya inicializado', async () => {
    const store = memoryStore()
    const { view } = scenario(store)
    await view(owner)
    await expect(store.run(tx => execute(tx, {
      ownerSub: other.sub, identity: other, now, allowTeens: true,
    }, { type: 'view' }))).rejects.toThrow(/propietario/)
    expect((await view(other)).status).toBe('invitedOnly')
    expect((await view(owner)).role).toBe('owner')
  })

  it('solo el sub preconfigurado obtiene el rol propietario y puede invitar a un administrador antes de crear grupo', async () => {
    const { call, view, invite, accept } = scenario()
    expect(await view({ ...owner, sub: other.sub })).toEqual({
      status: 'invitedOnly', name: owner.name, email: owner.email, recoveryAvailable: true,
    })
    expect(await view(owner)).toMatchObject({ role: 'owner', status: 'needsFamily' })
    await expect(call(other, familyCommand)).rejects.toBeInstanceOf(Denied)
    await expect(invite(owner, member)).rejects.toBeInstanceOf(Denied)
    const token = await invite(owner, admin, 'admin')
    await expect(accept(admin, token, 17)).rejects.toThrow(/18 años/)
    expect((await accept(admin, token, 18)).view).toMatchObject({ status: 'needsFamily', role: 'admin', age: 18 })
    await expect(call(admin, save)).rejects.toBeInstanceOf(Denied)
    const first = (await call(owner, familyCommand)).view
    const second = (await call(admin, familyCommand)).view
    expect(first.family!.id).not.toBe(second.family!.id)
    expect(first.family!.members).toHaveLength(1)
    expect(second.snapshot?.answers).toEqual({ age: 18 })
    await expect(call(owner, familyCommand)).rejects.toBeInstanceOf(Denied)
    await expect(call(admin, familyCommand)).rejects.toBeInstanceOf(Denied)
    await expect(invite(admin, other, 'admin')).rejects.toBeInstanceOf(Denied)
    await expect(invite(admin, owner)).rejects.toBeInstanceOf(Denied)
    for (const cmd of [leave, erase]) {
      await expect(call(owner, cmd)).rejects.toBeInstanceOf(Denied)
    }
  })

  it('limita la gestión de hogares, invitaciones y traslados al responsable de cada grupo', async () => {
    const { call, view, createAdmin, invite, accept } = scenario()
    const group = (await call(owner, familyCommand)).view.family!
    const family = (await createAdmin()).family!
    const updated = (await call(admin, { type: 'addHousehold', name: 'Casa Sur' })).view.family!
    const householdId = updated.households[1]!.id
    const invitation = { type: 'invite', role: 'member', email: member.email, householdId } as const
    await expect(call(owner, invitation)).rejects.toBeInstanceOf(Denied)
    const issued = await call(admin, invitation)
    const guest = (await accept(member, issued.invitationToken!)).view
    const memberId = guest.snapshot!.profile.id
    expect(guest.role).toBe('member')
    expect(guest.family?.members[1]).toEqual({ name: member.name, role: 'member', householdId, id: memberId })
    expect(guest.invitations).toBeUndefined()
    expect(guest.recoveries).toBeUndefined()
    expect((await view(owner)).family).toEqual(group)
    const move = { type: 'move', memberId, householdId: family.households[0]!.id } as const
    for (const cmd of [familyCommand, move, { type: 'addHousehold', name: 'Casa' },
      { ...invitation, email: other.email }] as const) {
      await expect(call(member, cmd)).rejects.toBeInstanceOf(Denied)
    }
    await expect(call(owner, { ...move, householdId: group.households[0]!.id })).rejects.toBeInstanceOf(Denied)
    await expect(call(admin, { ...move, householdId: group.households[0]!.id })).rejects.toBeInstanceOf(Denied)
    await call(admin, move)
    expect((await view(member)).family?.members[1]?.householdId).toBe(move.householdId)
    await expect(invite(owner, member)).rejects.toBeInstanceOf(Denied)
    await expect(invite(owner, member, 'admin')).rejects.toBeInstanceOf(Denied)
    await expect(call(admin, leave)).rejects.toThrow(/sin administrador/)
    await expect(call(admin, erase)).rejects.toThrow(/sin administrador/)
    expect((await view(admin)).family?.members).toHaveLength(2)
  })

  it('no deja permisos vigentes al salir el último administrador y conserva su único grupo al volver', async () => {
    const { createAdmin, call, invite, accept } = scenario()
    const original = await createAdmin()
    const link = await invite(admin, member)
    await call(admin, leave)
    await expect(accept(member, link)).rejects.toBeInstanceOf(Denied)
    await expect(call(admin, familyCommand)).rejects.toBeInstanceOf(Denied)
    const restored = (await accept(admin, await invite(owner, admin, 'admin'))).view
    expect(restored.family).toEqual(original.family)
    expect(restored.snapshot).toEqual(original.snapshot)
    await expect(accept(member, link)).rejects.toBeInstanceOf(Denied)
    expect((await call(admin, erase)).view.status).toBe('invitedOnly')
  })
})

describe('Invitaciones de un solo uso', () => {
  it('guarda solo el hash, sin exponerlo en la lista de invitaciones ni en los errores', async () => {
    const { store, rows } = inspectedStore()
    const { call, view, invite, accept } = scenario(store)
    await call(owner, familyCommand)
    const token = await invite(owner, member)
    const digest = createHash('sha256').update(token).digest('hex')
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const stored = JSON.stringify([...rows])
    expect(stored).toContain(digest)
    expect(stored).not.toContain(token)
    expect(stored).not.toContain(owner.sub)
    const listed = await view(owner)
    expect(JSON.stringify(listed)).not.toContain(digest)
    expect(JSON.stringify(listed)).not.toContain(token)
    expect(listed.invitations![0]!.expiresAt).toBe(now + twoDays)
    await expect(accept(other, token)).rejects.toThrow(/cuenta de Google/)
    await expect(accept(member, token + 'x')).rejects.not.toThrow(token)
    expect((await view(owner)).invitations).toEqual(listed.invitations)
    await accept({ ...member, email: member.email.toUpperCase() }, token)
    expect(JSON.stringify([...rows])).not.toContain(digest)
    expect((await view(owner)).invitations).toEqual([])
    await expect(accept(member, token)).rejects.toBeInstanceOf(Denied)
  })

  it('revoca solo los enlaces propios, reemplaza al reenviar y caduca justo a las 48 horas', async () => {
    const { call, view, createAdmin, invite, accept } = scenario()
    await call(owner, familyCommand)
    await createAdmin()
    const first = await invite(owner, member)
    const next = await invite(owner, member)
    expect(first).not.toBe(next)
    await expect(accept(member, first)).rejects.toBeInstanceOf(Denied)
    const revoke = { type: 'revoke', invitationId: (await view(owner)).invitations![0]!.id } as const
    await expect(call(admin, revoke)).rejects.toBeInstanceOf(Denied)
    await expect(call(member, revoke)).rejects.toBeInstanceOf(Denied)
    await call(owner, revoke)
    await expect(accept(member, next)).rejects.toBeInstanceOf(Denied)
    const token = await invite(owner, member)
    await expect(call(member, { type: 'acceptInvite', token, age: 18 }, { now: now + twoDays })).rejects.toBeInstanceOf(Denied)
    expect((await call(owner, { type: 'view' }, { now: now + twoDays })).view.invitations).toEqual([])
  })

  it('acepta justo antes de vencer y protege la edad y la habilitación de adolescentes', async () => {
    const { call, invite, accept } = scenario()
    await call(owner, familyCommand)
    const token = await invite(owner, member)
    for (const age of [14, 15.5, 111]) await expect(accept(member, token, age)).rejects.toBeInstanceOf(Denied)
    const application = { type: 'acceptInvite', token, age: 15 } as const
    await expect(call(member, application, { allowTeens: false })).rejects.toThrow(/adolescentes/)
    const result = await call(member, application, { now: now + twoDays - 1 })
    expect(result.view.snapshot).toMatchObject({ answers: { age: 15 }, step: 1 })
    await expect(call(member, save, { allowTeens: false })).rejects.toBeInstanceOf(Denied)
    await expect(call(member, { type: 'view' }, { allowTeens: false })).rejects.toBeInstanceOf(Denied)
    const download = await call(member, { type: 'export' }, { allowTeens: false })
    expect(download.exported).toMatchObject({ snapshot: result.view.snapshot })
    expect(download.view.family).toBeUndefined()
    expect(download.view.snapshot).toBeUndefined()
    await expect(call(member, { ...save, action: { ...save.action, answers: { age: 18 } } })).rejects.toThrow(/edad/)
    await expect(call(member, { ...save, action: { type: 'generate', answers: example } })).rejects.toThrow(/edad/)
    await expect(call(member, { ...save, action: { type: 'generate', answers: { ...example, age: 15, goal: 'Bajar de peso' } } }))
      .rejects.toBeInstanceOf(Denied)
    await expect(call(owner, { ...save, action: { ...save.action, answers: { age: 17 } } })).rejects.toThrow(/18 años/)
  })

  it('resuelve dos aceptaciones simultáneas del último cupo incluso en hogares distintos', async () => {
    const { call, view, addMember, invite, accept } = scenario()
    await call(owner, familyCommand)
    for (const name of ['Eva', 'Luis', 'Diego']) await addMember(person(name))
    const home = (await call(owner, { type: 'addHousehold', name: 'Segundo' })).view.family!.households[1]!
    const first = await invite(owner, member)
    const second = await call(owner, { type: 'invite', email: other.email, role: 'member', householdId: home.id })
    const results = await Promise.allSettled([accept(member, first), accept(other, second.invitationToken!)])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } })
    const current = await view(owner)
    expect(current.family?.members).toHaveLength(5)
    expect(current.invitations).toHaveLength(1)
    await expect(invite(owner, replacement)).rejects.toThrow(/cinco/)
    const won = results[0]!.status === 'fulfilled'
    await call(won ? member : other, leave)
    await accept(won ? other : member, won ? second.invitationToken! : first)
    expect((await view(owner)).family?.members).toHaveLength(5)
  })

  it('solo crea un perfil cuando se acepta el mismo enlace en dos dispositivos', async () => {
    const { call, view, invite, accept } = scenario()
    await call(owner, familyCommand)
    const link = await invite(owner, member)
    const results = await Promise.allSettled([accept(member, link), accept(member, link)])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect((await view(owner)).family!.members).toHaveLength(2)
  })
})

describe('Historial por identidad y ciclo de la membresía', () => {
  it('el propietario exporta únicamente su historial y no puede eliminar su cuenta ni dejar el grupo', async () => {
    const { call, view, invite, addMember, request } = scenario()
    await call(owner, familyCommand)
    const own = await call(owner, {
      type: 'planner', revision: 0, action: { type: 'generate', answers: example },
    })
    await addMember(member)
    const saved = (await call(member, save)).view.snapshot
    await request(member)
    await invite(owner, other)
    const before = await view(owner)
    const result = await call(owner, { type: 'export' })
    expect(result.exported).toEqual({ role: 'owner', status: 'active', snapshot: own.view.snapshot })
    expect(result.view).toEqual(before)
    for (const cmd of [leave, erase]) await expect(call(owner, cmd)).rejects.toThrow(/sucesión/)
    expect(await view(owner)).toEqual(before)
    expect((await view(member)).snapshot).toEqual(saved)
  })

  it('mantiene privados los planes, valida la revisión y conserva una sola activación', async () => {
    const { call, view, addMember } = scenario()
    await call(owner, familyCommand)
    const first = await addMember(member)
    const second = await addMember(other)
    const generate = { type: 'planner', revision: 0, action: { type: 'generate', answers: example } } as const
    const plan = (await call(member, generate)).view.snapshot!
    expect(plan.draft!.profileId).toBe(first.snapshot!.profile.id)
    expect((await view(other)).snapshot).toEqual(second.snapshot)
    const secondPlan = (await call(other, generate)).view.snapshot!
    const workoutId = plan.draft!.days[0]!.workout!.id
    const change = { type: 'planner', revision: plan.revision, action: { type: 'reschedule', workoutId, time: '22:00' } } as const
    await expect(call(other, change)).rejects.toBeInstanceOf(Denied)
    const revised = (await call(member, change)).view.snapshot!
    await expect(call(member, change)).rejects.toMatchObject({ status: 409 })
    const acceptPlan = { type: 'planner', revision: revised.revision, action: { type: 'accept' } } as const
    const [left, right] = await Promise.all([call(member, acceptPlan), call(member, acceptPlan)])
    expect(left).toEqual(right)
    expect(left.view.snapshot?.active?.days[0]?.workout?.time).toBe('22:00')
    expect((await view({ ...member })).snapshot).toEqual(left.view.snapshot)
    expect((await view(other)).snapshot).toEqual(secondPlan)
    const manager = await view(owner)
    expect(manager.family!.members[1]).toEqual({
      id: first.snapshot!.profile.id, name: member.name, role: 'member', householdId: manager.family!.households[0]!.id,
    })
    expect(JSON.stringify(manager)).not.toContain('22:00')
    const file = (await call(other, { type: 'export' })).exported
    expect(file).toEqual({ role: 'member', status: 'active', snapshot: secondPlan })
    expect(JSON.stringify(file)).not.toContain(first.snapshot!.profile.id)
  })

  it('al salir libera un cupo, exige otra invitación al mismo grupo y recupera el mismo perfil', async () => {
    const { call, view, createAdmin, invite, accept } = scenario()
    await call(owner, familyCommand)
    await createAdmin()
    const link = await invite(admin, member)
    await accept(member, link)
    const saved = (await call(member, save)).view.snapshot!
    const inactive = (await call(member, leave)).view
    expect(inactive).toEqual({ status: 'inactive', role: 'member', age: 25, email: member.email, name: member.name })
    expect((await view(admin)).family!.members).toHaveLength(1)
    expect(await view(member)).toEqual(inactive)
    await expect(accept(member, link)).rejects.toBeInstanceOf(Denied)
    await expect(call(member, save)).rejects.toBeInstanceOf(Denied)
    await expect(invite(owner, member)).rejects.toBeInstanceOf(Denied)
    await expect(invite(owner, member, 'admin')).rejects.toBeInstanceOf(Denied)
    expect((await call(member, { type: 'export' })).exported).toEqual({
      role: 'member', status: 'inactive', snapshot: saved,
    })
    const newLink = await invite(admin, member)
    await expect(accept({ ...member, sub: 'otra-identidad' }, newLink)).rejects.toBeInstanceOf(Denied)
    await expect(accept(member, newLink, 26)).rejects.toThrow(/edad/)
    const returned = (await accept(member, newLink)).view
    expect(returned.snapshot).toEqual(saved)
    expect(returned.family!.members).toHaveLength(2)
  })

  it.each(['active', 'inactive'] as const)('borra definitivamente el historial %s y sus solicitudes', async status => {
    const { call, view, addMember, invite, accept, request, approve } = scenario()
    await call(owner, familyCommand)
    const first = await addMember(member)
    await call(member, save)
    const requestId = await request(member)
    let stale: string | undefined
    if (status === 'inactive') {
      await call(member, leave)
      stale = await invite(owner, member)
    }
    await expect(call(member, { type: 'delete', confirm: false } as unknown as AccountCommand)).rejects.toBeInstanceOf(Denied)
    expect((await call(member, erase)).view.status).toBe('invitedOnly')
    expect((await view(owner)).family!.members).toHaveLength(1)
    expect((await view(owner)).recoveries).toEqual([])
    await expect(call(member, { type: 'export' })).rejects.toBeInstanceOf(Denied)
    if (stale) await expect(accept(member, stale)).rejects.toBeInstanceOf(Denied)
    const fresh = await addMember(member)
    expect(fresh.snapshot!.profile.id).not.toBe(first.snapshot!.profile.id)
    expect(fresh.snapshot!.answers).toEqual({ age: 25 })
    expect(fresh.snapshot!.revision).toBe(0)
    await expect(approve(requestId)).rejects.toBeInstanceOf(Denied)
  })
})

describe('Límites de almacenamiento y vencimientos', () => {
  it('cuenta el hogar inicial y no crea más de cinco por grupo', async () => {
    const { call, view, createAdmin } = scenario()
    await call(owner, familyCommand)
    for (let i = 2; i <= 5; i++) await call(owner, { type: 'addHousehold', name: 'Hogar ' + i })
    await expect(call(owner, { type: 'addHousehold', name: 'Otro' })).rejects.toThrow(/cinco hogares/)
    expect((await view(owner)).family?.households).toHaveLength(5)
    expect((await createAdmin()).family?.households).toHaveLength(1)
  })

  it('limita cada emisor a 32 enlaces, admite reenvío y limpia dos listas vencidas dentro de 90 claves', async () => {
    const inspected = inspectedStore()
    const { call, view, createAdmin, invite } = scenario(inspected.store)
    await call(owner, familyCommand)
    await createAdmin()
    for (let i = 0; i < 32; i++) {
      await invite(owner, person('a' + i))
      await invite(admin, person('b' + i))
    }
    await expect(invite(owner, member)).rejects.toThrow(/32 invitaciones/)
    await expect(invite(admin, member)).rejects.toThrow(/32 invitaciones/)
    await invite(admin, person('b0'))
    expect((await view(admin)).invitations).toHaveLength(32)
    const result = await call(owner, {
      type: 'invite', email: person('b0').email, role: 'member',
    }, { now: now + twoDays })
    expect(inspected.maxKeys()).toBeGreaterThanOrEqual(64)
    expect(result.view.invitations).toHaveLength(1)
    expect((await call(admin, { type: 'view' }, { now: now + twoDays })).view.invitations).toEqual([])
    expect(JSON.stringify([...inspected.rows])).not.toContain(person('b31').email)
  })

  it('retira la lista y los índices al borrar un administrador con enlaces pendientes', async () => {
    const { store, rows } = inspectedStore()
    const { call, createAdmin, invite, accept } = scenario(store)
    const created = await createAdmin()
    const first = await invite(admin, member)
    for (let i = 1; i < 32; i++) await invite(admin, person('c' + i))
    await call(admin, erase)
    const stored = JSON.stringify([...rows])
    expect(stored).not.toContain(created.snapshot!.profile.id)
    expect(stored).not.toContain(member.email)
    await expect(accept(member, first)).rejects.toBeInstanceOf(Denied)
  })

  it('vence a los siete días sin ampliar el plazo por reintentar y rechaza la aprobación anterior', async () => {
    const { call, addMember, request, view } = scenario()
    await call(owner, familyCommand)
    const before = await addMember(member)
    const requestId = await request(member)
    const expires = now + 7 * 24 * 60 * 60 * 1000
    const again = { type: 'requestRecovery', previousEmail: member.email } as const
    await call(replacement, again, { now: expires - 1 })
    expect((await call(owner, { type: 'view' }, { now: expires - 1 })).view.recoveries![0]!.id).toBe(requestId)
    await expect(call(owner, { type: 'approveRecovery', requestId, identityChecked: true }, { now: expires }))
      .rejects.toBeInstanceOf(Denied)
    expect((await call(owner, { type: 'view' }, { now: expires })).view.recoveries).toEqual([])
    expect((await view(member)).snapshot).toEqual(before.snapshot)
    await call(replacement, again, { now: expires })
    expect((await call(owner, { type: 'view' }, { now: expires })).view.recoveries![0]!.id).not.toBe(requestId)
  })

  it('limita a 64 solicitudes pendientes en total y libera los cupos vencidos', async () => {
    const { call, view, addMember } = scenario()
    await call(owner, familyCommand)
    await addMember(member)
    const cmd = { type: 'requestRecovery', previousEmail: member.email } as const
    for (let i = 0; i < 64; i++) await call(person('nuevo' + i), cmd)
    await expect(call(replacement, cmd)).rejects.toThrow(/demasiadas solicitudes/)
    await call(person('nuevo1'), cmd)
    expect((await view(owner)).recoveries).toHaveLength(64)
    const later = { now: now + 7 * 24 * 60 * 60 * 1000 }
    await call(replacement, cmd, later)
    expect((await call(owner, { type: 'view' }, later)).view.recoveries).toEqual([
      { id: expect.any(String), previousEmail: member.email, newEmail: replacement.email },
    ])
  })
})

describe('Recuperación mediante otra cuenta de Google', () => {
  it('oculta perfiles inexistentes y protege al propietario y las cuentas ya vinculadas', async () => {
    const { call, view, addMember } = scenario()
    await call(owner, familyCommand)
    await addMember(member)
    for (const previousEmail of [other.email, owner.email, member.email]) {
      const result = await call(replacement, { type: 'requestRecovery', previousEmail })
      expect(result.view).toEqual({
        name: replacement.name, email: replacement.email, status: 'invitedOnly', recoveryAvailable: true,
      })
    }
    expect((await view(owner)).recoveries).toHaveLength(1)
    expect((await view(owner)).recoveries![0]!.previousEmail).toBe(member.email)
    await expect(call(member, { type: 'requestRecovery', previousEmail: other.email })).rejects.toBeInstanceOf(Denied)
    await expect(call({ ...member, sub: other.sub }, {
      type: 'requestRecovery', previousEmail: owner.email,
    })).rejects.toBeInstanceOf(Denied)
    expect(await view({ ...member, sub: other.sub })).not.toHaveProperty('snapshot')
  })

  it('exige autorización del propietario y verificación externa, sin revelar historial ni crear otra plaza', async () => {
    const { call, view, createAdmin, addMember, request, approve } = scenario()
    await createAdmin()
    await addMember(member, admin)
    const saved = (await call(member, save)).view
    const requestId = await request(member)
    expect(await request(member)).toBe(requestId)
    expect((await view(admin)).recoveries).toBeUndefined()
    expect((await view(owner)).recoveries).toEqual([{
      id: requestId, previousEmail: member.email, newEmail: replacement.email,
    }])
    await expect(approve(requestId, admin)).rejects.toBeInstanceOf(Denied)
    await expect(approve(requestId, replacement)).rejects.toBeInstanceOf(Denied)
    await expect(call(owner, {
      type: 'approveRecovery', requestId, identityChecked: false,
    } as unknown as AccountCommand)).rejects.toBeInstanceOf(Denied)
    expect((await view(replacement)).status).toBe('invitedOnly')
    expect((await view(member)).snapshot).toEqual(saved.snapshot)
    const approved = await approve(requestId)
    expect(approved.view.recoveries).toEqual([])
    expect(approved.view.snapshot).toBeUndefined()
    await expect(approve(requestId)).rejects.toBeInstanceOf(Denied)
    expect((await view(member)).status).toBe('invitedOnly')
    await expect(call(member, { type: 'export' })).rejects.toBeInstanceOf(Denied)
    const restored = await view(replacement)
    expect(restored.role).toBe('member')
    expect(restored.family).toEqual(saved.family)
    expect(restored.snapshot).toEqual({
      ...saved.snapshot, profile: { ...saved.snapshot!.profile, email: replacement.email },
    })
  })

  it('conserva los permisos del administrador y sus invitaciones al cambiar de identidad', async () => {
    const { createAdmin, invite, accept, view, request, approve } = scenario()
    const original = await createAdmin()
    const pending = await invite(admin, member)
    await approve(await request(admin))
    const recovered = await view(replacement)
    expect(recovered.role).toBe('admin')
    expect(recovered.family).toEqual(original.family)
    expect(recovered.invitations).toHaveLength(1)
    await expect(invite(admin, other)).rejects.toBeInstanceOf(Denied)
    expect((await accept(member, pending)).view.family!.id).toBe(original.family!.id)
    await expect(invite(replacement, other, 'admin')).rejects.toBeInstanceOf(Denied)
  })

  it('si la persona sale antes de la autorización, conserva el estado inactivo y anula los enlaces anteriores', async () => {
    const { call, view, addMember, invite, accept, request, approve } = scenario()
    await call(owner, familyCommand)
    const original = await addMember(member)
    const requestId = await request(member)
    await call(member, leave)
    const oldInvite = await invite(owner, member)
    const newInvite = await invite(owner, replacement)
    await approve(requestId)
    expect((await view(replacement)).status).toBe('inactive')
    expect((await view(owner)).family!.members).toHaveLength(1)
    await expect(accept(member, oldInvite)).rejects.toBeInstanceOf(Denied)
    await expect(accept(replacement, newInvite)).rejects.toBeInstanceOf(Denied)
    const rejoined = await addMember(replacement)
    expect(rejoined.snapshot!.profile.id).toBe(original.snapshot!.profile.id)
  })

  it('no sobrescribe el perfil de quien aceptó otra invitación durante la revisión', async () => {
    const { call, view, addMember, request, approve } = scenario()
    await call(owner, familyCommand)
    const first = await addMember(member)
    const requestId = await request(member)
    const second = await addMember(replacement)
    await expect(approve(requestId)).rejects.toBeInstanceOf(Denied)
    expect((await view(member)).snapshot).toEqual(first.snapshot)
    expect((await view(replacement)).snapshot).toEqual(second.snapshot)
  })
})
