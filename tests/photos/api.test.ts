import { describe, expect, it, vi } from 'vitest'
import { execute } from '../../server/accounts'
import { accountKey, type Account } from '../../server/accounts/model'
import type { RequestData } from '../../server/api'
import { progressPhotos, type PhotoEntry, type PhotoFile, type PhotoTransport } from '../../server/photos'
import { createProgressPhotoApi } from '../../server/photos/api'
import type { Access } from '../../server/port'
import { memoryStore } from '../../server/store'
import type { AccountCommand } from '../../src/contracts/accounts'

const origin = 'https://piloto.example.test'
const date = '2025-12-16'
const oldDate = '2025-11-16'
const now = Date.parse(date + 'T12:00:00Z')
const identity = (sub: string) => ({ sub, email: sub + '@example.test', name: sub })
const root = identity('root'), admin = identity('admin'), member = identity('ana')
const peer = identity('eva'), outsider = identity('luis'), teen = identity('pablo')
const people = [root, admin, member, peer, outsider, teen]
// Un píxel PNG sintético, sin datos de cámara.
const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC'
const file = (): PhotoFile => ({ format: 'png', bytes: Buffer.from(base64, 'base64') })

async function fixture(cleanup?: 'immediate' | 'deferred') {
  const store = memoryStore()
  const access = (person: ReturnType<typeof identity>): Access =>
    ({ identity: person, ownerSub: root.sub, allowTeens: true, now })
  const account = (person: ReturnType<typeof identity>, cmd: AccountCommand) =>
    store.run(tx => execute(tx, access(person), cmd))
  async function join(issuer: ReturnType<typeof identity>, person: ReturnType<typeof identity>,
    role: 'admin' | 'member' = 'member', age = 25) {
    const { invitationToken } = await account(issuer, { type: 'invite', role, email: person.email })
    const { view } = await account(person, { type: 'acceptInvite', token: invitationToken!, age })
    return view
  }
  const create = { type: 'createFamily', name: 'Grupo ficticio', household: 'Casa' } as const
  const initialOwner = await account(root, create)
  await store.run(async tx => {
    const key = accountKey(initialOwner.view.snapshot!.profile.id)
    const owner = (await tx.get<Account>(key))!
    owner.snapshot.answers.age = 25
    tx.put(key, owner)
  })
  await join(root, outsider)
  await join(root, admin, 'admin')
  await account(admin, create)
  const view = await join(admin, member)
  await join(admin, peer)
  await join(admin, teen, 'member', 16)

  const objects = new Map<string, PhotoFile>()
  const put = vi.fn<PhotoTransport['put']>(async ({ key, file }) => { objects.set(key, structuredClone(file)) })
  const get = vi.fn<PhotoTransport['get']>(async ({ key }) => structuredClone(objects.get(key)!))
  const drop = vi.fn<PhotoTransport['delete']>(async ({ key }) => { objects.delete(key) })
  const normalize = vi.fn(async (_file: PhotoFile) => file())
  let clock = now
  const transport = { put, get, delete: drop }
  const photos = progressPhotos(store, transport, () => clock, { cleanup })
  const worker = progressPhotos(store, transport, () => clock)
  const authenticate = vi.fn(async (token: string) => {
    const person = people.find(item => item.sub === token)
    if (!person) throw new Error('Credencial ficticia inválida.')
    return person
  })
  const settings = { store, ownerSub: root.sub, allowTeens: true, origin, authenticate }
  const api = createProgressPhotoApi(settings, photos, normalize)

  const request = (command: unknown, token = member.sub): RequestData => ({
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify(command),
  })
  const post = (command: unknown, token?: string) => api(request(command, token))
  async function reserve(day = date): Promise<PhotoEntry> {
    const response = await post({ type: 'reserve', date: day })
    expect(response.statusCode).toBe(200)
    return JSON.parse(response.body)
  }
  return { account, api, request, post, reserve, settings, photos, view, worker,
    normalize, authenticate, put, get, drop, objects, advance: (ms: number) => { clock += ms } }
}

const confirmation = (entry: PhotoEntry) => ({ type: 'confirm', photoId: entry.photoId, format: 'png', base64 })

describe('API privada de fotos de progreso', () => {
  it('exporta una referencia y un archivo propios después de salir sin habilitar la galería', async () => {
    const { account, post, reserve, get } = await fixture()
    const entry = await reserve()
    const reference = { date: entry.date, photoId: entry.photoId }
    expect(await post(confirmation(entry))).toMatchObject({ statusCode: 200 })
    for (const identity of [peer, outsider]) {
      expect(JSON.parse((await post({ type: 'exportPage' }, identity.sub)).body)).toEqual({ entries: [] })
      expect(await post({ type: 'exportFile', photoId: entry.photoId }, identity.sub)).toMatchObject({ statusCode: 404 })
    }
    expect(await post({ type: 'exportPage' }, teen.sub)).toMatchObject({ statusCode: 403 })
    expect(get).not.toHaveBeenCalled()
    await account(member, { type: 'leave', confirm: true })
    await account(peer, { type: 'leave', confirm: true })
    expect(JSON.parse((await post({ type: 'exportPage' }, peer.sub)).body)).toEqual({ entries: [] })
    expect(await post({ type: 'exportFile', photoId: entry.photoId }, peer.sub)).toMatchObject({ statusCode: 404 })
    expect(await post({ type: 'list' })).toMatchObject({ statusCode: 403 })
    expect(await post({ type: 'read', photoId: entry.photoId })).toMatchObject({ statusCode: 403 })
    expect(JSON.parse((await post({ type: 'exportPage' })).body)).toEqual({ entries: [reference] })
    const result = await post({ type: 'exportFile', photoId: entry.photoId })
    expect(result).toMatchObject({ statusCode: 200, headers: { 'cache-control': 'no-store, private' } })
    expect(JSON.parse(result.body)).toEqual({ entry: reference, file: { format: 'png', base64 } })
    expect(get).toHaveBeenCalledOnce()
  })

  it('rechaza ámbitos del cliente y cursores inválidos antes de leer archivos', async () => {
    const { post, reserve, get } = await fixture()
    const { date, photoId, profileId, familyId } = await reserve()
    for (const command of [
      { type: 'exportPage', profileId }, { type: 'exportFile', photoId, familyId },
      { type: 'exportPage', after: { date, photoId, familyId } },
      { type: 'exportPage', after: { date: '2025-02-29', photoId } },
      { type: 'exportFile', photoId: 'otro' },
    ]) expect(await post(command)).toMatchObject({ statusCode: 400 })
    expect(get).not.toHaveBeenCalled()
  })

  it('encola reemplazo, borrado y vaciado sin DELETE inline y conserva la respuesta pending', async () => {
    const { post, reserve, objects, drop, worker } = await fixture('deferred')
    const first = await reserve()
    expect(await post(confirmation(first))).toMatchObject({ statusCode: 200 })
    const replacement = await reserve()
    expect(await post(confirmation(replacement))).toMatchObject({ statusCode: 200 })
    expect(JSON.parse((await post({ type: 'list' })).body)).toEqual([replacement])
    expect(objects.size).toBe(2)

    const unused = await reserve(oldDate)
    expect(JSON.parse((await post({ type: 'remove', photoId: unused.photoId })).body)).toEqual({ pending: false })
    expect(JSON.parse((await post({ type: 'remove', photoId: replacement.photoId })).body)).toEqual({ pending: true })
    const last = await reserve(oldDate)
    expect(await post(confirmation(last))).toMatchObject({ statusCode: 200 })
    expect(JSON.parse((await post({ type: 'eraseAll', confirm: true })).body)).toEqual({ pending: true })
    expect(JSON.parse((await post({ type: 'list' })).body)).toEqual([])
    expect(objects.size).toBe(3)
    expect(drop).not.toHaveBeenCalled()

    expect(await worker.retryPending()).toEqual({ pendingProfiles: 1 })
    expect(await worker.retryPending()).toEqual({ pendingProfiles: 1 })
    expect(await worker.retryPending()).toEqual({ pendingProfiles: 0 })
    expect(objects.size).toBe(0)
    expect(drop.mock.calls.map(([request]) => request.tags.hgPhotoId)).toEqual([first.photoId, replacement.photoId, last.photoId])
    expect(JSON.parse((await post({ type: 'eraseAll', confirm: true })).body)).toEqual({ pending: false })
  })

  it('cierra el acceso sin las dos dependencias y aplica las comprobaciones HTTP comunes', async () => {
    const { api, post, request, settings, photos, normalize, authenticate } = await fixture()
    const req = request({ type: 'list' })
    for (const [change, status] of [
      [{ method: 'GET' }, 405],
      [{ headers: { ...req.headers, origin: 'https://otra.example.test' } }, 403],
      [{ headers: { ...req.headers, 'content-type': 'text/plain' } }, 415],
      [{ headers: { ...req.headers, authorization: undefined } }, 401],
    ] as const) expect((await api({ ...req, ...change })).statusCode).toBe(status)
    expect(authenticate).not.toHaveBeenCalled()
    expect((await post({ type: 'list' }, 'otra-credencial')).statusCode).toBe(401)
    for (const disabled of [
      createProgressPhotoApi(settings, photos), createProgressPhotoApi(settings, undefined, normalize),
    ]) expect((await disabled(req)).statusCode).toBe(503)
    expect(normalize).not.toHaveBeenCalled()
  })

  it('reserva, normaliza, confirma una vez, lee y borra la foto propia', async () => {
    const { post, reserve, view, normalize, put, drop } = await fixture()
    const entry = await reserve()
    expect(entry).toMatchObject({ profileId: view.snapshot!.profile.id, familyId: view.family!.id, kind: 'photo', date })
    expect(await reserve()).toEqual(entry)
    expect(JSON.parse((await post({ type: 'list' })).body)).toEqual([])
    // El doble normaliza los bytes de entrada a una representación válida y estable.
    const request = { ...confirmation(entry), base64: 'AQID' }
    const confirmed = await post(request)
    expect(confirmed.statusCode).toBe(200)
    expect(JSON.parse(confirmed.body)).toEqual(entry)
    expect(normalize).toHaveBeenCalledWith({ format: 'png', bytes: Buffer.from([1, 2, 3]) })
    expect(JSON.parse((await post(request)).body)).toEqual(entry)
    expect(put).toHaveBeenCalledOnce()
    expect(put.mock.calls[0][0].file.format).toBe('png')
    expect(Buffer.from(put.mock.calls[0][0].file.bytes).toString('base64')).toBe(base64)

    expect(JSON.parse((await post({ type: 'list' })).body)).toEqual([entry])
    const read = await post({ type: 'read', photoId: entry.photoId })
    expect(read.statusCode).toBe(200)
    expect(read.headers).toMatchObject({ 'cache-control': 'no-store, private', 'content-type': 'application/json; charset=utf-8' })
    expect(JSON.parse(read.body)).toEqual({ entry, file: { format: 'png', base64 } })
    expect(JSON.parse((await post({ type: 'remove', photoId: entry.photoId })).body)).toEqual({ pending: false })
    expect((await post({ type: 'read', photoId: entry.photoId })).statusCode).toBe(404)
    expect(drop).toHaveBeenCalledOnce()
  })

  it('impide cruces de titular entre roles y familias antes del normalizador', async () => {
    const { post, reserve, put, get, drop, normalize } = await fixture()
    const ready = await reserve()
    expect((await post(confirmation(ready))).statusCode).toBe(200)
    const draft = await reserve(oldDate)
    normalize.mockClear()
    for (const person of [admin, peer, root, outsider]) {
      expect(JSON.parse((await post({ type: 'list' }, person.sub)).body)).toEqual([])
      for (const cmd of [
        confirmation(draft), { type: 'read', photoId: ready.photoId }, { type: 'remove', photoId: ready.photoId },
      ]) expect((await post(cmd, person.sub)).statusCode).toBe(404)
    }
    expect((await post({ type: 'list' }, teen.sub)).statusCode).toBe(403)
    expect((await post(confirmation(draft), teen.sub)).statusCode).toBe(403)
    expect(normalize).not.toHaveBeenCalled()
    expect(put).toHaveBeenCalledOnce()
    expect(get).not.toHaveBeenCalled()
    expect(drop).not.toHaveBeenCalled()
  })

  it('rechaza campos adicionales, Base64 no canónico, exceso de bytes y reservas vencidas', async () => {
    const { api, request, post, reserve, advance, normalize, put } = await fixture()
    const entry = await reserve()
    const cmd = confirmation(entry)
    for (const invalid of [
      { type: 'list', familyId: entry.familyId }, { ...cmd, profileId: entry.profileId },
      { type: 'read', photoId: entry.photoId.toUpperCase() }, { ...cmd, photoId: '../otra' },
      { ...cmd, format: 'gif' }, { ...cmd, base64: '' }, { ...cmd, base64: 'AQI' },
      { ...cmd, base64: 'AB==' }, { ...cmd, base64: base64 + ' ' },
      { type: 'eraseAll', confirm: false }, { type: 'reserve', date: '2026-02-30' },
      { type: 'reserve', date, timeZone: 'Zona/Imposible' },
    ]) expect((await post(invalid)).statusCode).toBe(400)
    expect((await api({ ...request(cmd), body: '{' })).statusCode).toBe(400)
    expect((await post({ ...cmd, base64: Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64') })).statusCode).toBe(413)
    expect((await post({ ...cmd, base64: 'a'.repeat(3 * 1024 * 1024) })).statusCode).toBe(413)
    advance(15 * 60_000)
    expect((await post(cmd)).statusCode).toBe(410)
    expect(normalize).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
    const renewed = await reserve()
    expect(renewed.photoId).not.toBe(entry.photoId)
    expect((await post(cmd)).statusCode).toBe(404)
    expect((await post(confirmation(renewed))).statusCode).toBe(200)
    expect(put).toHaveBeenCalledOnce()
  })

  it('vuelve a autorizar tras normalizar y no guarda si el titular salió durante la operación', async () => {
    const { post, reserve, account, normalize, put } = await fixture()
    const entry = await reserve()
    normalize.mockImplementationOnce(async () => {
      await account(member, { type: 'leave', confirm: true })
      return file()
    })
    expect((await post(confirmation(entry))).statusCode).toBe(403)
    expect(put).not.toHaveBeenCalled()
  })

  it('exige confirmar el borrado completo y conserva las fotos de otros titulares', async () => {
    const { post, reserve, drop, objects } = await fixture()
    const own = await reserve()
    const peerReservation = await post({ type: 'reserve', date }, peer.sub)
    expect(peerReservation.statusCode).toBe(200)
    const their = JSON.parse(peerReservation.body) as PhotoEntry
    expect((await post(confirmation(own))).statusCode).toBe(200)
    expect((await post(confirmation(their), peer.sub)).statusCode).toBe(200)
    expect((await post({ type: 'eraseAll' })).statusCode).toBe(400)
    expect(JSON.parse((await post({ type: 'eraseAll', confirm: true })).body)).toEqual({ pending: false })
    expect(JSON.parse((await post({ type: 'list' })).body)).toEqual([])
    expect(JSON.parse((await post({ type: 'list' }, peer.sub)).body)).toEqual([their])
    expect(drop).toHaveBeenCalledOnce()
    expect(objects.size).toBe(1)
  })
})
