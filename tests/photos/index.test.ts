import { describe, expect, it, vi } from 'vitest'
import { crc32 } from 'node:zlib'
import { execute } from '../../server/accounts'
import { accountKey, emailKey, familyKey, loginKey, type Account, type Family } from '../../server/accounts/model'
import { progressPhotos, stagePhotoErasure, type PhotoCleanupTransport, type PhotoFile, type PhotoTransport } from '../../server/photos'
import type { Access, Store } from '../../server/port'
import { memoryStore } from '../../server/store'
import type { AccountCommand } from '../../src/contracts/accounts'

const now = Date.parse('2026-12-17T02:00:00Z')
const day = '2026-12-16'
const before = '2026-11-16'
const identity = (sub: string): Access => ({
  identity: { sub, email: sub + '@example.test', name: sub },
  ownerSub: 'root', allowTeens: true, now,
})
const owner = identity('root'), admin = identity('manager'), member = identity('member')
const other = identity('sibling'), teen = identity('teen')
// PNG sintético de un píxel, sin datos de cámara.
function file(): PhotoFile {
  return { format: 'png', bytes: new Uint8Array(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC',
    'base64',
  )) }
}

async function fixture() {
  const store = memoryStore()
  const run = (access: Access, command: AccountCommand) =>
    store.run(tx => execute(tx, { ...access, allowCrossAccountRecovery: true }, command))
  async function join(manager: Access, person: Access, age = 24, role: 'member' | 'admin' = 'member') {
    const { invitationToken } = await run(manager, { type: 'invite', email: person.identity.email, role })
    return (await run(person, { type: 'acceptInvite', token: invitationToken!, age })).view
  }
  const create = { type: 'createFamily', name: 'Grupo', household: 'Hogar' } as const
  const root = (await run(owner, create)).view
  await join(owner, admin, 24, 'admin')
  await run(admin, create)
  const view = await join(admin, member)
  await join(admin, other)
  await join(admin, teen, 16)
  const profileId = view.snapshot!.profile.id, familyId = view.family!.id
  const objects = new Map<string, PhotoFile>()
  const put = vi.fn<PhotoTransport['put']>(async request => {
    if (objects.has(request.key)) throw new Error('Objeto duplicado')
    objects.set(request.key, structuredClone(request.file))
  })
  const get = vi.fn<PhotoTransport['get']>(async request => structuredClone(objects.get(request.key)!))
  const drop = vi.fn<PhotoTransport['delete']>(async request => { objects.delete(request.key) })
  const dropIfPresent = vi.fn<NonNullable<PhotoCleanupTransport['deleteIfPresent']>>(async (request, options) => {
    if (!objects.has(request.key)) return 'absent'
    await drop(request, options)
    return 'deleted'
  })
  let time = now
  const restart = (cleanup?: 'immediate' | 'deferred') =>
    progressPhotos(store, { put, get, delete: drop, deleteIfPresent: dropIfPresent }, () => time, { cleanup })
  const photos = restart()
  async function upload(date = day, access = member) {
    const row = await photos.reserve(access, date)
    return photos.confirm(access, row.photoId, file())
  }
  return { photos, store, run, join, root, profileId, familyId, restart, upload, objects, put, get, drop, dropIfPresent,
    advance: (ms: number) => { time += ms } }
}

describe('Índice privado de fotos', () => {
  it('consulta fotos sin intentar inicializar ni reparar la identidad propietaria', async () => {
    const store = memoryStore()
    const writes = vi.fn(() => { throw new Error('La consulta intentó escribir.') })
    const reads = vi.fn<(key: string) => void>()
    const readOnly: Store = {
      run: operation => store.run(tx => operation({
        get: key => { reads(key); return tx.get(key) }, put: writes, remove: writes,
      })),
    }
    const transport = { put: vi.fn(), get: vi.fn(), delete: vi.fn() }
    const photos = progressPhotos(readOnly, transport, () => now)
    await expect(photos.list(owner)).rejects.toMatchObject({ status: 403 })
    expect(writes).not.toHaveBeenCalled()
    expect(await store.run(tx => tx.get(loginKey(owner.identity.sub)))).toBeUndefined()
    expect(await store.run(tx => tx.get('accounts:owner'))).toBeUndefined()

    const { view } = await store.run(tx => execute(tx, owner, { type: 'createFamily', name: 'Grupo', household: 'Hogar' }))
    const pk = accountKey(view.snapshot!.profile.id)
    await store.run(async tx => {
      const account = (await tx.get<Account>(pk))!
      account.snapshot.answers.age = 25
      tx.put(pk, account)
    })
    expect(await photos.list(owner)).toEqual([])
    expect(writes).not.toHaveBeenCalled()

    await store.run(async tx => { tx.remove('accounts:owner') })
    await expect(photos.list(owner)).rejects.toMatchObject({ status: 403 })
    expect(writes).not.toHaveBeenCalled()
    expect(await store.run(tx => tx.get('accounts:owner'))).toBeUndefined()

    // Un marcador puede sobrevivir a la cuenta y al vínculo de inicio de sesión.
    const login = loginKey(owner.identity.sub)
    await store.run(async tx => {
      tx.put('accounts:owner', login)
      tx.remove(login)
      tx.remove(pk)
    })
    expect(await store.run(tx => tx.get(emailKey(owner.identity.email)))).toBe(view.snapshot!.profile.id)
    reads.mockClear()
    await expect(photos.list(owner)).rejects.toMatchObject({ status: 403 })
    expect(reads.mock.calls).toEqual([[login], ['accounts:owner']])
    expect(writes).not.toHaveBeenCalled()
  })

  it('reserva una referencia por fecha y solo publica después de confirmar una carga privada', async () => {
    const { photos, profileId, familyId, put, get, objects, store } = await fixture()
    const [row, again] = await Promise.all([photos.reserve(member, day), photos.reserve(member, day)])
    expect(again).toEqual(row)
    const { photoId } = row
    expect(photoId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    expect(row).toEqual({ kind: 'photo', date: day, familyId, profileId, photoId })
    expect(await photos.list(member)).toEqual([])
    await expect(photos.read(member, photoId)).rejects.toMatchObject({ status: 404 })
    expect(get).not.toHaveBeenCalled()
    const source = file()
    const request = photos.confirm(member, photoId, source)
    source.bytes.fill(0)
    expect(await request).toEqual(row)
    expect(await photos.confirm(member, photoId, file())).toEqual(row)
    expect(put).toHaveBeenCalledTimes(1)
    const key = 'progress/v1/' + profileId + '/' + photoId
    const tags = { hgProfileId: profileId, hgPhotoId: photoId }
    expect(put).toHaveBeenCalledWith({
      key, tags: { ...tags, hgAction: 'PutObject' }, IfNoneMatch: '*', ServerSideEncryption: 'AES256',
      file: file(), deadline: now + 60_000,
    })
    const saved = await photos.read(member, photoId)
    expect(saved).toEqual({ entry: row, file: file() })
    expect(get).toHaveBeenCalledWith({ key, tags: { ...tags, hgAction: 'GetObject' } })
    saved.file.bytes.fill(0)
    expect(objects.get(key)).toEqual(file())
    const raw = await store.run(tx => tx.get('photos:' + profileId))
    expect(JSON.stringify(raw)).not.toMatch(/bytes|progress\/v1|@|example|URL/)
    expect(await photos.list(member)).toEqual([row])
  })

  it('rechaza fechas futuras, fechas imposibles, identificadores ajenos, contenedores falsos y metadatos', async () => {
    const { photos, put } = await fixture()
    for (const date of ['2026-12-17', '2026-02-29', '2026-4-1']) {
      await expect(photos.reserve(member, date)).rejects.toMatchObject({ status: 400 })
    }
    await expect(photos.reserve(member, day, 'zona-inventada')).rejects.toMatchObject({ status: 400 })
    await expect(photos.confirm(member, '../perfil', file())).rejects.toMatchObject({ status: 404 })
    const { photoId } = await photos.reserve(member, day)
    for (const input of [
      { ...file(), key: 'ajena' }, { ...file(), format: 'jpeg' as const },
      { ...file(), bytes: new Uint8Array(2 * 1024 * 1024 + 1) },
      { ...file(), bytes: new Uint8Array([...file().bytes, 1]) },
    ]) await expect(photos.confirm(member, photoId, input)).rejects.toMatchObject({ status: 400 })
    expect(put).not.toHaveBeenCalled()
  })

  it('no publica bytes distintos a los confirmados aunque sean de un contenedor válido', async () => {
    const { photos, upload, put, get } = await fixture()
    const { photoId } = await upload()
    const bytes = Buffer.from(file().bytes)
    const offset = bytes.indexOf('pHYs')
    bytes.writeUInt32BE(100, offset + 4)
    bytes.writeUInt32BE(crc32(bytes.subarray(offset, offset + 13)), offset + 13)
    const modified = { format: 'png' as const, bytes }
    await expect(photos.confirm(member, photoId, modified)).rejects.toMatchObject({ status: 409 })
    expect(put).toHaveBeenCalledTimes(1)
    get.mockResolvedValueOnce(modified)
    await expect(photos.read(member, photoId)).rejects.toMatchObject({ status: 503 })
  })

  it('ni el rol propietario, ni un administrador, ni un familiar pueden leer, confirmar o borrar por otro', async () => {
    const { photos, store, root, run, upload, get, put, drop } = await fixture()
    const pk = accountKey(root.snapshot!.profile.id)
    await store.run(async tx => {
      const account = (await tx.get<Account>(pk))!
      account.snapshot.answers.age = 25
      tx.put(pk, account)
    })
    const { photoId } = await upload()
    const draft = await photos.reserve(member, before)
    const { view } = await run(admin, { type: 'addHousehold', name: 'Otro hogar' })
    const household = view.family!.households.find(row => row.name === 'Otro hogar')!
    const { view: sibling } = await run(other, { type: 'view' })
    await run(admin, { type: 'move', memberId: sibling.snapshot!.profile.id, householdId: household.id })
    for (const actor of [admin, other, owner]) {
      expect(await photos.list(actor)).toEqual([])
      await expect(photos.read(actor, photoId)).rejects.toMatchObject({ status: 404 })
      await expect(photos.confirm(actor, draft.photoId, file())).rejects.toMatchObject({ status: 404 })
      await expect(photos.remove(actor, photoId)).rejects.toMatchObject({ status: 404 })
      expect(await photos.exportPhotos(actor).next()).toEqual({ done: true })
    }
    expect(put).toHaveBeenCalledTimes(1)
    expect(get).not.toHaveBeenCalled()
    expect(drop).not.toHaveBeenCalled()
    expect(await photos.list(member)).toHaveLength(1)
  })

  it('exige una membresía vigente y una edad adulta incluso si allowTeens es true para cuentas', async () => {
    const { photos, store, familyId, profileId, get, put, drop } = await fixture()
    const impersonator = { ...other, identity: { ...other.identity, email: member.identity.email } }
    for (const actor of [owner, teen, identity('guest'), impersonator]) {
      for (const op of [
        photos.reserve(actor, day), photos.list(actor), photos.read(actor, 'id'),
        photos.confirm(actor, 'id', file()), photos.remove(actor, 'id'),
        photos.eraseAll(actor, true), photos.exportPhotos(actor).next(),
      ]) await expect(op).rejects.toMatchObject({ status: 403 })
    }
    const pk = familyKey(familyId)
    const original = (await store.run(tx => tx.get<Family>(pk)))!
    const householdId = original.members.find(row => row.id === profileId)!.householdId
    for (const family of [
      { ...original, households: original.households.filter(row => row.id !== householdId) },
      { ...original, members: original.members.filter(row => row.id !== profileId) },
    ]) {
      await store.run(async tx => { tx.put(pk, family) })
      await expect(photos.reserve(member, day)).rejects.toMatchObject({ status: 403 })
      await expect(photos.list(member)).rejects.toMatchObject({ status: 403 })
    }
    expect([put, get, drop].every(mock => !mock.mock.calls.length)).toBe(true)
  })

  it('exporta una foto confirmada a la vez y revalida la cuenta incluso durante la lectura', async () => {
    const { photos, upload, run, get, objects, join } = await fixture()
    const recent = await upload()
    const first = await upload(before)
    await photos.reserve(member, '2026-11-30')
    await upload(day, other)
    const exported = photos.exportPhotos(member)
    expect((await exported.next()).value).toEqual({ entry: first, file: file() })
    expect(get).toHaveBeenCalledTimes(1)
    get.mockImplementationOnce(async ({ key }) => {
      await run(member, { type: 'leave', confirm: true })
      return objects.get(key)!
    })
    await expect(exported.next()).rejects.toMatchObject({ status: 403 })
    await expect(photos.list(member)).rejects.toMatchObject({ status: 403 })
    await join(admin, member)
    expect(await photos.list(member)).toEqual([first, recent])
    const recovered = identity('new-login')
    await run(recovered, { type: 'requestRecovery', previousEmail: member.identity.email })
    const [request] = (await run(owner, { type: 'view' })).view.recoveries!
    await run(owner, { type: 'approveRecovery', requestId: request.id, identityChecked: true })
    await expect(photos.list(member)).rejects.toMatchObject({ status: 403 })
    expect((await photos.read(recovered, recent.photoId)).entry).toEqual(recent)
  })
})

describe('Exportación individual de fotos', () => {
  it('pagina referencias confirmadas en orden sin leer archivos ni incluir borradores', async () => {
    const { photos, get, upload } = await fixture()
    const entries = []
    for (let i = 27; i >= 1; i--) {
      const { photoId, date } = await upload('2026-11-' + String(i).padStart(2, '0'))
      entries.unshift({ photoId, date })
    }
    await photos.reserve(member, day)
    const first = await photos.exportPage(member)
    expect(first).toEqual({ entries: entries.slice(0, 25), next: entries[24] })
    expect(await photos.exportPage(member, first.next)).toEqual({ entries: entries.slice(25) })
    expect(await photos.exportPage(member, entries[26])).toEqual({ entries: [] })
    expect(get).not.toHaveBeenCalled()
  })

  it('deniega un archivo en tránsito si cambia el hogar y permite reintentar al mismo titular', async () => {
    const { photos, upload, run, get, profileId, objects } = await fixture()
    const { date, photoId } = await upload()
    const { view } = await run(admin, { type: 'addHousehold', name: 'Otro hogar' })
    const householdId = view.family!.households.find(row => row.name === 'Otro hogar')!.id
    get.mockImplementationOnce(async ({ key }) => {
      await run(admin, { type: 'move', memberId: profileId, householdId })
      return objects.get(key)!
    })
    await expect(photos.exportFile(member, photoId)).rejects.toMatchObject({ status: 409 })
    expect(await photos.exportFile(member, photoId)).toEqual({ entry: { date, photoId }, file: file() })
    await expect(photos.exportFile(other, photoId)).rejects.toMatchObject({ status: 404 })
  })

  it('interrumpe la lectura al salir y permite repetirla desde la cuenta inactiva', async () => {
    const { photos, upload, run, get, objects } = await fixture()
    const { date, photoId } = await upload()
    get.mockImplementationOnce(async ({ key }) => {
      await run(member, { type: 'leave', confirm: true })
      return objects.get(key)!
    })
    await expect(photos.exportFile(member, photoId)).rejects.toMatchObject({ status: 409 })
    expect(await photos.exportFile(member, photoId)).toEqual({ entry: { date, photoId }, file: file() })
    await expect(photos.list(member)).rejects.toMatchObject({ status: 403 })
  })

  it('interrumpe una lectura al recuperar el acceso y habilita el archivo al inicio de sesión nuevo', async () => {
    const { photos, upload, run, get, objects } = await fixture()
    const { date, photoId } = await upload()
    await run(member, { type: 'leave', confirm: true })
    const recovered = identity('export-recovered')
    await run(recovered, { type: 'requestRecovery', previousEmail: member.identity.email })
    const [request] = (await run(owner, { type: 'view' })).view.recoveries!
    get.mockImplementationOnce(async ({ key }) => {
      await run(owner, { type: 'approveRecovery', requestId: request.id, identityChecked: true })
      return objects.get(key)!
    })
    await expect(photos.exportFile(member, photoId)).rejects.toMatchObject({ status: 403 })
    await expect(photos.exportPage(member)).rejects.toMatchObject({ status: 403 })
    expect(await photos.exportFile(recovered, photoId)).toEqual({ entry: { date, photoId }, file: file() })
    await expect(photos.list(recovered)).rejects.toMatchObject({ status: 403 })
  })

  it('interrumpe una lectura si la cuenta inactiva se elimina mientras llega la foto', async () => {
    const { photos, upload, run, get, objects } = await fixture()
    const { photoId } = await upload()
    await run(member, { type: 'leave', confirm: true })
    get.mockImplementationOnce(async ({ key }) => {
      const bytes = objects.get(key)!
      await run(member, { type: 'delete', confirm: true })
      return bytes
    })
    await expect(photos.exportFile(member, photoId)).rejects.toMatchObject({ status: 403 })
    await expect(photos.exportPage(member)).rejects.toMatchObject({ status: 403 })
  })

  it('rechaza un índice de familia anterior tanto con la cuenta activa como inactiva', async () => {
    const { photos, upload, run, store, root, profileId, get } = await fixture()
    const { photoId } = await upload()
    await store.run(async tx => {
      const key = 'photos:' + profileId
      const index = (await tx.get<Record<string, unknown>>(key))!
      tx.put(key, { ...index, familyId: root.family!.id })
    })
    for (const status of ['active', 'inactive']) {
      if (status === 'inactive') await run(member, { type: 'leave', confirm: true })
      await expect(photos.exportPage(member)).rejects.toMatchObject({ status: 403 })
      await expect(photos.exportFile(member, photoId)).rejects.toMatchObject({ status: 403 })
    }
    expect(get).not.toHaveBeenCalled()
  })
})

describe('Confirmación, concurrencia y eliminación definitiva', () => {
  it('delega la limpieza si una carga exitosa pierde la confirmación del índice', async () => {
    const { restart, put, drop, dropIfPresent, objects } = await fixture()
    const photos = restart('deferred')
    const { photoId } = await photos.reserve(member, day)
    put.mockImplementationOnce(async ({ key, file }) => {
      expect(await photos.remove(member, photoId)).toEqual({ pending: true })
      objects.set(key, file)
    })
    await expect(photos.confirm(member, photoId, file())).rejects.toMatchObject({ status: 409 })
    expect(objects.size).toBe(1)
    expect(drop).not.toHaveBeenCalled()
    expect(dropIfPresent).not.toHaveBeenCalled()
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(drop).toHaveBeenCalledOnce()
    expect(objects.size).toBe(0)
  })

  it('una reserva vencida desaparece sin intentar borrar un objeto que nunca se subió', async () => {
    const { photos, restart, advance, drop, put } = await fixture()
    const { photoId } = await photos.reserve(member, day)
    advance(15 * 60_000)
    await expect(photos.confirm(member, photoId, file())).rejects.toMatchObject({ status: 409 })
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect((await photos.reserve(member, day)).photoId).not.toBe(photoId)
    expect(put).not.toHaveBeenCalled()
    expect(drop).not.toHaveBeenCalled()
  })

  it('no reemplaza la foto anterior si se pierde la confirmación de escritura y elimina la huérfana', async () => {
    const { photos, put, get, objects, restart, advance, upload } = await fixture()
    const original = await upload()
    const replacement = await photos.reserve(member, day)
    put.mockImplementationOnce(async ({ key, file }) => {
      objects.set(key, file)
      throw new Error('Detalle privado del transporte ' + key)
    })
    await expect(photos.confirm(member, replacement.photoId, file())).rejects.toMatchObject({
      status: 503, message: 'No se pudo completar la operación con la foto.',
    })
    expect(await photos.list(member)).toEqual([original])
    expect(objects.size).toBe(2)
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 1 })
    advance(60_000)
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(objects.size).toBe(1)
    expect((await photos.read(member, original.photoId)).entry).toEqual(original)
    get.mockRejectedValueOnce(new Error('Detalle privado'))
    await expect(photos.read(member, original.photoId)).rejects.toMatchObject({
      status: 503, message: 'No se pudo completar la operación con la foto.',
    })
  })

  it('protege la carga en curso ante otro envío y reintenta borrar solo la versión sustituida', async () => {
    const { photos, put, drop, upload, restart, objects } = await fixture()
    const original = await upload()
    const replacement = await photos.reserve(member, day)
    put.mockImplementationOnce(async ({ key, file }) => {
      await expect(photos.confirm(member, replacement.photoId, file)).rejects.toMatchObject({ status: 409 })
      expect(await photos.list(member)).toEqual([original])
      objects.set(key, file)
    })
    drop.mockRejectedValueOnce(new Error('Fallo de borrado'))
    expect(await photos.confirm(member, replacement.photoId, file())).toEqual(replacement)
    expect(put).toHaveBeenCalledTimes(2)
    expect(objects.size).toBe(2)
    await expect(photos.read(member, original.photoId)).rejects.toMatchObject({ status: 404 })
    expect(await photos.list(member)).toEqual([replacement])
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(objects.size).toBe(1)
    expect(drop).toHaveBeenCalledTimes(2)
    expect(drop.mock.calls[1][0]).toEqual(drop.mock.calls[0][0])
    expect(drop.mock.calls[1][0]).toEqual({
      key: 'progress/v1/' + original.profileId + '/' + original.photoId,
      tags: { hgAction: 'DeleteObject', hgProfileId: original.profileId, hgPhotoId: original.photoId },
    })
  })

  it('bloquea la lectura antes del borrado y tolera una respuesta de eliminación perdida', async () => {
    const { photos, upload, drop, objects, restart } = await fixture()
    const row = await upload()
    drop.mockImplementationOnce(async ({ key }) => {
      objects.delete(key)
      throw new Error('Respuesta perdida')
    })
    expect(await photos.remove(member, row.photoId)).toEqual({ pending: true })
    await expect(photos.read(member, row.photoId)).rejects.toMatchObject({ status: 404 })
    expect(await restart().remove(member, row.photoId)).toEqual({ pending: false })
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(drop).toHaveBeenCalledTimes(2)
    expect(await photos.list(member)).toEqual([])
  })

  it('bloquea nuevas altas durante el borrado completo y conserva intactas las fotos del otro perfil', async () => {
    const { photos, upload, drop, restart, objects } = await fixture()
    const sibling = await upload(day, other)
    await upload()
    await upload(before)
    await photos.reserve(member, '2026-12-10')
    drop.mockRejectedValueOnce(new Error('Servicio temporalmente indisponible'))
    expect(await photos.eraseAll(member, true)).toEqual({ pending: true })
    expect(drop).toHaveBeenCalledTimes(2)
    expect(await photos.list(member)).toEqual([])
    await expect(photos.reserve(member, day)).rejects.toMatchObject({ status: 409 })
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(drop).toHaveBeenCalledTimes(3)
    expect(objects.size).toBe(1)
    expect((await photos.read(other, sibling.photoId)).entry).toEqual(sibling)
    expect(await photos.eraseAll(member, true)).toEqual({ pending: false })
    expect(await photos.reserve(member, day)).toMatchObject({ date: day })
  })

  it('encola la baja junto con la cuenta y termina el borrado aunque ya no haya sesión', async () => {
    const { photos, upload, store, drop, restart, profileId, join, objects } = await fixture()
    const original = await upload()
    await expect(store.run(tx => stagePhotoErasure(tx, profileId))).rejects.toMatchObject({ status: 409 })
    async function erase(rollback = false) {
      return store.run(async tx => {
        const result = await execute(tx, member, { type: 'delete', confirm: true })
        expect(result.deletedProfileId).toBe(profileId)
        if (rollback) throw new Error('Revertir')
      })
    }
    await expect(erase(true)).rejects.toThrow('Revertir')
    expect(await photos.list(member)).toEqual([original])
    await erase()
    expect(drop).not.toHaveBeenCalled()
    await expect(photos.list(member)).rejects.toMatchObject({ status: 403 })
    drop.mockRejectedValueOnce(new Error('Servicio interrumpido'))
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 1 })
    const next = await join(admin, member)
    expect(next.snapshot!.profile.id).not.toBe(profileId)
    expect(await photos.list(member)).toEqual([])
    const newPhoto = await upload()
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(await store.run(tx => tx.get('photos:' + profileId))).toBeUndefined()
    expect(await photos.list(member)).toEqual([newPhoto])
    expect(objects.size).toBe(1)
  })

  it('no pierde una escritura en vuelo al borrar la cuenta entre la reserva y la confirmación', async () => {
    const { photos, store, objects, put, restart, drop, profileId } = await fixture()
    const draft = await photos.reserve(member, day)
    put.mockImplementationOnce(async ({ key, file }) => {
      await store.run(async tx => {
        const result = await execute(tx, member, { type: 'delete', confirm: true })
        expect(result.deletedProfileId).toBe(profileId)
      })
      expect(await restart().retryPending()).toEqual({ pendingProfiles: 1 })
      expect(drop).not.toHaveBeenCalled()
      objects.set(key, file)
    })
    await expect(photos.confirm(member, draft.photoId, file())).rejects.toMatchObject({ status: 403 })
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(drop).toHaveBeenCalledTimes(1)
    expect(objects.size).toBe(0)
  })

  it('vuelve a encolar una escritura tardía si el primer barrido terminó antes del transporte', async () => {
    const { photos, advance, put, objects, drop, restart } = await fixture()
    const draft = await photos.reserve(member, day)
    put.mockImplementationOnce(async ({ key, file }) => {
      advance(61_000)
      expect(await restart().retryPending()).toEqual({ pendingProfiles: 1 })
      objects.set(key, file)
      drop.mockRejectedValueOnce(new Error('Interrupción'))
    })
    await expect(photos.confirm(member, draft.photoId, file())).rejects.toMatchObject({ status: 409 })
    expect(await photos.list(member)).toEqual([])
    expect(objects.size).toBe(1)
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(objects.size).toBe(0)
  })

  it('conserva una carga incierta tras reiniciar, incluso si el primer borrado encuentra la clave ausente', async () => {
    const { photos, advance, put, objects, dropIfPresent, restart, store, profileId } = await fixture()
    const draft = await photos.reserve(member, day)
    let capture!: (request: Parameters<PhotoTransport['put']>[0]) => void
    const sending = new Promise<Parameters<PhotoTransport['put']>[0]>(resolve => { capture = resolve })
    put.mockImplementationOnce(request => {
      capture(request)
      // Simular la pérdida del proceso. La promesa de confirmación nunca se reanuda.
      return new Promise(() => {})
    })
    void photos.confirm(member, draft.photoId, file())
    const { key, file: bytes } = await sending
    advance(60_000)

    expect(await restart().retryPending()).toEqual({ pendingProfiles: 1 })
    expect(dropIfPresent).toHaveBeenCalledOnce()
    const current = () => store.run(tx => tx.get<{ rows: { lastDelete?: string }[] }>('photos:' + profileId))
    expect((await current())?.rows[0].lastDelete).toBe('absent')

    dropIfPresent.mockRejectedValueOnce(new Error('Fallo ficticio del transporte.'))
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 1 })
    expect((await current())?.rows[0].lastDelete).toBe('failed')

    const replacement = await restart().reserve(member, day)
    expect(replacement.photoId).not.toBe(draft.photoId)
    await expect(restart().checkConfirmation(member, draft.photoId)).rejects.toMatchObject({ status: 409 })
    objects.set(key, bytes)
    expect(await restart().list(member)).toEqual([])
    await expect(restart().read(member, draft.photoId)).rejects.toMatchObject({ status: 404 })
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 1 })
    expect(objects.has(key)).toBe(false)
    expect(await restart().reserve(member, day)).toEqual(replacement)
    expect(put).toHaveBeenCalledOnce()
  })

  it('conserva la foto anterior si el reemplazo es incierto y completa eraseAll cuando llega la carga tardía', async () => {
    const { photos, upload, put, advance, objects, restart, dropIfPresent } = await fixture()
    const previous = await upload()
    const replacement = await photos.reserve(member, day)
    put.mockRejectedValueOnce(new Error('Se perdió la respuesta del PUT.'))
    await expect(photos.confirm(member, replacement.photoId, file())).rejects.toMatchObject({ status: 503 })
    expect(await restart().list(member)).toEqual([previous])

    expect(await restart().eraseAll(member, true)).toEqual({ pending: true })
    expect(await restart().list(member)).toEqual([])
    expect(objects.size).toBe(0)
    expect(dropIfPresent).not.toHaveBeenCalled()
    advance(60_000)
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 1 })
    await expect(restart().reserve(member, day)).rejects.toMatchObject({ status: 409 })

    const lastPut = put.mock.calls[1][0]
    objects.set(lastPut.key, lastPut.file)
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(objects.size).toBe(0)
    expect((await restart().reserve(member, day)).photoId).not.toBe(replacement.photoId)
  })

  it('reparte el presupuesto entre perfiles incluso si el primero falla y el proceso se reinicia', async () => {
    const { upload, run, drop, restart } = await fixture()
    const first = await upload(day, member)
    const second = await upload(day, other)
    await run(member, { type: 'delete', confirm: true })
    await run(other, { type: 'delete', confirm: true })
    drop.mockRejectedValueOnce(new Error('Fallo temporal.'))
    expect(await restart().retryPending({ maxProfiles: 1 })).toEqual({ pendingProfiles: 2 })
    expect(await restart().retryPending({ maxDeletes: 1 })).toEqual({ pendingProfiles: 1 })
    expect(await restart().retryPending({ maxProfiles: 1 })).toEqual({ pendingProfiles: 0 })
    expect(drop.mock.calls.map(([cmd]) => cmd.tags.hgPhotoId)).toEqual([first.photoId, second.photoId, first.photoId])
  })

  it('conserva un recibo llegado al límite y comprueba el plazo antes de iniciar otro borrado', async () => {
    const { upload, run, drop, objects, restart, advance } = await fixture()
    await upload(day, member)
    await upload(day, other)
    await run(member, { type: 'delete', confirm: true })
    await run(other, { type: 'delete', confirm: true })
    drop.mockImplementationOnce(async ({ key }) => {
      objects.delete(key)
      advance(15_000)
    })
    expect(await restart().retryPending({ deadline: now + 20_000 })).toEqual({ pendingProfiles: 2 })
    expect(drop).toHaveBeenCalledOnce()
    expect(drop.mock.calls[0][1]?.abortSignal?.aborted).toBe(true)
    expect(await restart().retryPending({ deadline: now + 20_000 })).toEqual({ pendingProfiles: 2 })
    expect(drop).toHaveBeenCalledOnce()
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
    expect(drop).toHaveBeenCalledTimes(3)
  })

  it('retorna al agotar el presupuesto de un DELETE bloqueado y permite repetirlo', async () => {
    const { upload, run, drop, objects, restart } = await fixture()
    await upload()
    await run(member, { type: 'delete', confirm: true })
    let started!: () => void
    const deleting = new Promise<void>(resolve => { started = resolve })
    drop.mockImplementationOnce(() => {
      started()
      return new Promise(() => {})
    })
    vi.useFakeTimers()
    try {
      const pending = restart().retryPending({ deadline: now + 6_000 })
      await deleting
      const options = drop.mock.calls[0][1]
      expect(options?.deadline).toBe(now + 1000)
      expect(options?.abortSignal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1000)
      expect(await pending).toEqual({ pendingProfiles: 1 })
      expect(options?.abortSignal?.aborted).toBe(true)
      expect(objects.size).toBe(1)
      expect(await restart().retryPending()).toEqual({ pendingProfiles: 0 })
      expect(objects.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancela un borrado condicional sin retirar el trabajo cuando llega luego su recibo', async () => {
    const { photos, put, advance, dropIfPresent, restart } = await fixture()
    const draft = await photos.reserve(member, day)
    put.mockRejectedValueOnce(new Error('Respuesta de escritura perdida.'))
    await expect(photos.confirm(member, draft.photoId, file())).rejects.toMatchObject({ status: 503 })
    advance(60_000)

    const before = new AbortController()
    before.abort()
    expect(await restart().retryPending({ abortSignal: before.signal })).toEqual({ pendingProfiles: 1 })
    expect(dropIfPresent).not.toHaveBeenCalled()

    const controller = new AbortController()
    let started!: () => void
    let reply!: (result: 'deleted') => void
    const deleting = new Promise<void>(resolve => { started = resolve })
    dropIfPresent.mockImplementationOnce(() => new Promise(resolve => { reply = resolve; started() }))
    const deadline = now + 68_000
    const pending = restart().retryPending({ abortSignal: controller.signal, deadline })
    await deleting
    const options = dropIfPresent.mock.calls[0][1]
    expect(options?.deadline).toBe(deadline - 5_000)
    controller.abort()
    expect(await pending).toEqual({ pendingProfiles: 1 })
    expect(options?.abortSignal?.aborted).toBe(true)
    reply('deleted')
    // El doble vuelve a informar ausencia, como ocurriría si el DELETE anterior sí surtió efecto.
    expect(await restart().retryPending()).toEqual({ pendingProfiles: 1 })
    expect(dropIfPresent).toHaveBeenCalledTimes(2)
  })
})
