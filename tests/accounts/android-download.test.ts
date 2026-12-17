import { describe, expect, it, vi } from 'vitest'
import { execute } from '../../server/accounts'
import { authorizeAndroidDownload } from '../../server/accounts/android-download'
import { accountKey, emailKey, familyKey, loginKey, type Family } from '../../server/accounts/model'
import { memoryStore } from '../../server/store'
import type { AccountCommand, Identity } from '../../src/contracts/accounts'

const owner = { sub: 'propietaria', email: 'eva@example.test', name: 'Eva' }
const admin = { sub: 'administrador', email: 'luis@example.test', name: 'Luis' }
const member = { sub: 'integrante', email: 'isa@example.test', name: 'Isa' }
const stranger = { sub: 'otra', email: 'rosa@example.test', name: 'Rosa' }
const access = (identity: Identity) => ({
  identity, ownerSub: owner.sub, now: Date.UTC(2026, 11, 14, 15), allowTeens: false,
})

async function setup() {
  const store = memoryStore()
  const send = (identity: Identity, command: AccountCommand) =>
    store.run(tx => execute(tx, access(identity), command))
  const writes = vi.fn(() => { throw new Error('La autorización intentó escribir.') })
  const authorize = (identity: Identity, eligible?: ReadonlySet<string>) =>
    store.run(tx => authorizeAndroidDownload({ get: key => tx.get(key), put: writes, remove: writes }, access(identity), eligible))

  const { view: home } = await send(owner, { type: 'createFamily', name: 'Caobas', household: 'Casa' })
  const memberInvite = await send(owner, { type: 'invite', role: 'member', email: member.email })
  const { view: joined } = await send(member, { type: 'acceptInvite', age: 25, token: memberInvite.invitationToken! })
  const adminInvite = await send(owner, { type: 'invite', role: 'admin', email: admin.email })
  await send(admin, { type: 'acceptInvite', age: 25, token: adminInvite.invitationToken! })
  const { view: managed } = await send(admin, { type: 'createFamily', name: 'Robles', household: 'Sur' })
  return { store, send, authorize, writes, home, joined, managed }
}

describe('Autorización de descarga privada de Android', () => {
  it('autoriza a propietario, administrador e integrante activos de una familia habilitada', async () => {
    const { authorize, writes, home, joined, managed } = await setup()
    const eligible = new Set([home.family!.id, managed.family!.id])
    for (const [identity, view] of [[owner, home], [admin, managed], [member, joined]] as const) {
      await expect(authorize(identity, eligible)).resolves.toEqual({
        profileId: view.snapshot!.profile.id, familyId: view.family!.id,
      })
    }
    expect(writes).not.toHaveBeenCalled()
  })

  it('deniega por defecto y exige la familia vigente del titular', async () => {
    const { authorize, writes, home, managed } = await setup()
    await expect(authorize(owner)).rejects.toMatchObject({ status: 403 })
    await expect(authorize(owner, new Set())).rejects.toMatchObject({ status: 403 })
    await expect(authorize(owner, new Set([managed.family!.id]))).rejects.toMatchObject({ status: 403 })
    await expect(authorize(admin, new Set([home.family!.id]))).rejects.toMatchObject({ status: 403 })
    expect(writes).not.toHaveBeenCalled()
  })

  it('deniega invitados sin alta, cuentas ajenas y perfiles que salieron del grupo', async () => {
    const { authorize, send, writes, home } = await setup()
    const eligible = new Set([home.family!.id])
    await send(owner, { type: 'invite', role: 'member', email: stranger.email })
    await expect(authorize(stranger, eligible)).rejects.toMatchObject({ status: 403 })
    await expect(authorize({ ...stranger, email: member.email }, eligible)).rejects.toMatchObject({ status: 403 })
    await expect(authorize({ ...member, email: stranger.email }, eligible)).rejects.toMatchObject({ status: 403 })
    await send(member, { type: 'leave', confirm: true })
    await expect(authorize(member, eligible)).rejects.toMatchObject({ status: 403 })
    expect(writes).not.toHaveBeenCalled()
  })

  it('exige una familia activa al administrador aunque ya haya aceptado su invitación', async () => {
    const { authorize, send, writes, home } = await setup()
    const invite = await send(owner, { type: 'invite', role: 'admin', email: stranger.email })
    const { view } = await send(stranger, { type: 'acceptInvite', age: 25, token: invite.invitationToken! })
    expect(view.status).toBe('needsFamily')
    await expect(authorize(stranger, new Set([home.family!.id]))).rejects.toMatchObject({ status: 403 })
    expect(writes).not.toHaveBeenCalled()
  })

  const mismatches: { label: string; change: (family: Family, id: string) => Family }[] = [
    { label: 'ausente', change: (family, id) => ({ ...family, members: family.members.filter(row => row.id !== id) }) },
    { label: 'duplicada', change: (family, id) => ({ ...family, members: [...family.members, family.members.find(row => row.id === id)!] }) },
    { label: 'con otro rol', change: (family, id) => ({ ...family, members: family.members.map(row =>
      row.id === id ? { ...row, role: 'admin' } : row) }) },
    { label: 'sin hogar vigente', change: (family, id) => ({ ...family, members: family.members.map(row =>
      row.id === id ? { ...row, householdId: 'hogar-ausente' } : row) }) },
  ]
  it.each(mismatches)('deniega una membresía $label aunque la cuenta siga activa', async ({ change }) => {
    const { store, authorize, writes, home, joined } = await setup()
    const familyId = home.family!.id
    await store.run(async tx => {
      const key = familyKey(familyId)
      const current = await tx.get<Family>(key)
      tx.put(key, change(current!, joined.snapshot!.profile.id))
    })
    await expect(authorize(member, new Set([familyId]))).rejects.toMatchObject({ status: 403 })
    expect(writes).not.toHaveBeenCalled()
  })

  it('deniega la descarga antes de crear la cuenta propietaria sin inicializarla', async () => {
    const store = memoryStore()
    const writes = vi.fn(() => { throw new Error('La autorización intentó inicializar la cuenta.') })
    await expect(store.run(tx => authorizeAndroidDownload(
      { get: key => tx.get(key), put: writes, remove: writes }, access(owner), new Set(['familia-elegible']),
    ))).rejects.toMatchObject({ status: 403 })
    expect(writes).not.toHaveBeenCalled()
  })

  it('deniega la descarga con marcador de propietario y sin cuenta vinculada, sin consultar el correo', async () => {
    const { store, home } = await setup()
    const login = loginKey(owner.sub)
    const profileId = home.snapshot!.profile.id
    const reads = vi.fn<(key: string) => void>()
    const writes = vi.fn(() => { throw new Error('La autorización intentó escribir.') })
    await store.run(async tx => {
      expect(await tx.get('accounts:owner')).toBe(login)
      expect(await tx.get(emailKey(owner.email))).toBe(profileId)
      tx.remove(login)
      tx.remove(accountKey(profileId))
    })
    await expect(store.run(tx => authorizeAndroidDownload({
      get: key => { reads(key); return tx.get(key) }, put: writes, remove: writes,
    }, access(owner), new Set([home.family!.id])))).rejects.toMatchObject({ status: 403 })
    expect(reads.mock.calls).toEqual([[login], ['accounts:owner']])
    expect(writes).not.toHaveBeenCalled()
  })
})
