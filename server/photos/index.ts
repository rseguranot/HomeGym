import { createHash, randomUUID } from 'node:crypto'
import type { ISODate } from '../../src/contracts'
import { byDate, validDate } from '../../src/progress/core'
import { Denied, type Access, type Store } from '../port'
import { mealImage as validateContainer } from '../providers/meal-photo'
import {
  changed, find, load, markAll, markDeleted, missing, own, pendingProfiles, reference, save,
  type PhotoIndex,
} from './records'

export { stagePhotoErasure, type PhotoEntry } from './records'

export type PhotoFile = { format: 'jpeg' | 'png'; bytes: Uint8Array }
type Target<Action extends string> = {
  key: string
  tags: { hgProfileId: string; hgPhotoId: string; hgAction: Action }
}
export interface PhotoTransport {
  put(request: Target<'PutObject'> & {
    file: PhotoFile; deadline: number; IfNoneMatch: '*'; ServerSideEncryption: 'AES256'
  }): Promise<void>
  get(request: Target<'GetObject'>): Promise<PhotoFile>
  delete(request: Target<'DeleteObject'>): Promise<void>
}

const reservationMs = 15 * 60_000
const writeMs = 60_000
const unavailable = () => new Denied('No se pudo completar la operación con la foto.', 503)
const digest = (file: PhotoFile) => createHash('sha256').update(file.bytes).digest('hex')

// El validador de contenedores es local. No se invoca ningún proveedor de IA.
function validated(file: PhotoFile): PhotoFile {
  try {
    const { image } = validateContainer(file)
    return { format: image.format, bytes: image.source.bytes }
  } catch {
    throw new Denied('Revisa el formato y el tamaño de la foto de progreso.', 400)
  }
}

function target<A extends string>(hgProfileId: string, hgPhotoId: string, hgAction: A): Target<A> {
  return { key: `progress/v1/${hgProfileId}/${hgPhotoId}`, tags: { hgProfileId, hgPhotoId, hgAction } }
}

function ready(index: PhotoIndex, photoId: string) {
  const row = find(index, photoId)
  if (row.state !== 'ready' || !row.digest) throw missing()
  return { entry: reference(index, row), checksum: row.digest }
}

/** Ejecutar sobre el Store raíz. El transporte nunca corre dentro de una transacción reintentable. */
export function progressPhotos(store: Store, transport: PhotoTransport, clock = Date.now) {
  async function reserve(access: Access, date: ISODate, timeZone = 'America/Santo_Domingo') {
    let today: string
    try {
      today = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(access.now)
    } catch {
      throw new Denied('Revisa la zona horaria.', 400)
    }
    if (!validDate(date) || date > today) throw new Denied('Revisa la fecha de la foto.', 400)
    const now = clock()
    return store.run(async tx => {
      const index = await own(tx, access)
      if (index.erasing) throw changed()
      index.rows = index.rows.filter(row => row.state !== 'reserved' || row.until > now)
      const current = index.rows.find(row => row.date === date &&
        (row.state === 'reserved' || row.state === 'uploading'))
      if (current?.state === 'uploading') throw changed()
      if (current) return reference(index, current)
      // Tope del piloto por perfil, incluidas las operaciones pendientes.
      if (index.rows.length >= 1000) throw new Denied('El índice de fotos está lleno.', 409)
      const row = { photoId: randomUUID(), date, state: 'reserved', until: now + reservationMs } as const
      index.rows.push(row)
      await save(tx, index)
      return reference(index, row)
    })
  }

  // Solo se borran objetos cuyo retiro ya se confirmó en el índice. Un
  // DeleteObject repetido debe ser seguro aunque se haya perdido la respuesta.
  async function cleanup(profileId: string, only?: string) {
    const now = clock()
    const ids = await store.run(async tx => {
      const index = await load(tx, profileId)
      if (!index) return []
      const expired = index.rows.filter(row => (row.state === 'reserved' || row.state === 'uploading') &&
        row.until <= now)
      if (expired.length) {
        index.rows = index.rows.filter(row => row.state !== 'reserved' || row.until > now)
        for (const row of expired) if (row.state === 'uploading') markDeleted(row)
        await save(tx, index)
      }
      return index.rows.filter(row => row.state === 'deleting' && row.until <= now &&
        (!only || row.photoId === only)).map(row => row.photoId)
    })
    // Guardar avances por lote, sin reescribir todo el índice por cada foto.
    for (let start = 0; start < ids.length; start += 8) {
      const removed = new Set<string>()
      for (const id of ids.slice(start, start + 8)) {
        try {
          await transport.delete(target(profileId, id, 'DeleteObject'))
          removed.add(id)
        } catch {
          // Sigue en la cola. Las demás fotos pueden borrarse en este intento.
        }
      }
      if (!removed.size) continue
      await store.run(async tx => {
        const index = await load(tx, profileId)
        if (!index) return
        index.rows = index.rows.filter(row => !removed.has(row.photoId) || row.state !== 'deleting')
        await save(tx, index)
      })
    }
    return store.run(async tx => {
      const index = await load(tx, profileId)
      const pending = index?.rows.some(row => row.state === 'deleting' && (!only || row.photoId === only))
      return { pending: pending ?? false }
    })
  }

  // Comprueba el acceso antes de decodificar. confirm vuelve a comprobarlo al reclamar la reserva.
  async function checkConfirmation(access: Access, photoId: string): Promise<void> {
    await store.run(async tx => {
      const index = await own(tx, access)
      const row = find(index, photoId)
      // El digest de un reintento solo se puede comparar después de normalizar.
      if (row.state === 'ready' && row.digest && !index.erasing) return
      if (row.state !== 'reserved' || row.until <= clock() || index.erasing) throw changed()
    })
  }

  async function confirm(access: Access, photoId: string, source: PhotoFile) {
    const file = validated(source)
    const checksum = digest(file)
    const claim = await store.run(async tx => {
      const index = await own(tx, access)
      const row = find(index, photoId)
      if (row.state === 'ready' && row.digest === checksum) {
        return { done: true, entry: reference(index, row) } as const
      }
      const now = clock()
      if (row.state !== 'reserved' || row.until <= now || index.erasing) throw changed()
      row.state = 'uploading'
      row.until = now + writeMs
      await save(tx, index)
      return { done: false, entry: reference(index, row), deadline: row.until } as const
    })
    if (claim.done) return claim.entry
    const { profileId, familyId } = claim.entry
    let written = false
    let previous: string | undefined
    try {
      await transport.put({
        ...target(profileId, photoId, 'PutObject'), file, deadline: claim.deadline,
        ServerSideEncryption: 'AES256', IfNoneMatch: '*',
      })
      written = true
      previous = await store.run(async tx => {
        const index = await own(tx, access)
        const row = find(index, photoId)
        if (index.profileId !== profileId || index.familyId !== familyId ||
            row.state !== 'uploading' || row.until <= clock() || index.erasing) throw changed()
        const old = index.rows.find(item => item.date === row.date && item.state === 'ready')
        if (old) markDeleted(old)
        row.state = 'ready'
        row.digest = checksum
        row.until = 0
        await save(tx, index)
        return old?.photoId
      })
    } catch (error) {
      // Si la escritura falló con resultado incierto, respetar el límite antes de borrar.
      await store.run(async tx => {
        const index: PhotoIndex = await load(tx, profileId) ?? { profileId, familyId, erasing: false, rows: [] }
        const row = index.rows.find(item => item.photoId === photoId)
        if (row?.state === 'ready') return
        if (row) {
          markDeleted(row)
          if (written) row.until = 0
        } else {
          // El limpiador pudo terminar mientras llegaba una confirmación tardía.
          index.rows.push({ photoId, date: claim.entry.date, state: 'deleting', until: 0 })
        }
        await save(tx, index)
      })
      if (written) await cleanup(profileId, photoId)
      throw written && error instanceof Denied ? error : unavailable()
    }
    if (previous) await cleanup(profileId, previous)
    return claim.entry
  }

  async function list(access: Access) {
    return store.run(async tx => {
      const index = await own(tx, access)
      return index.rows.filter(row => row.state === 'ready').map(row => reference(index, row)).sort(byDate)
    })
  }

  async function read(access: Access, photoId: string) {
    const check = () => store.run(async tx => ready(await own(tx, access), photoId))
    const { entry, checksum } = await check()
    let file: PhotoFile
    try {
      file = validated(await transport.get(target(entry.profileId, photoId, 'GetObject')))
      if (digest(file) !== checksum) throw unavailable()
    } catch {
      throw unavailable()
    }
    // La cuenta pudo salir del grupo o borrar la foto mientras llegaban los bytes.
    const current = await check()
    if (current.entry.profileId !== entry.profileId || current.entry.familyId !== entry.familyId ||
        current.checksum !== checksum) throw changed()
    return { entry, file }
  }

  async function remove(access: Access, photoId: string) {
    const profileId = await store.run(async tx => {
      const index = await own(tx, access)
      const row = find(index, photoId)
      if (row.state === 'reserved') index.rows = index.rows.filter(item => item !== row)
      else markDeleted(row)
      await save(tx, index)
      return index.profileId
    })
    return cleanup(profileId, photoId)
  }

  async function eraseAll(access: Access, confirmed: true) {
    if (confirmed !== true) throw new Denied('Confirma el borrado de las fotos.', 400)
    const profileId = await store.run(async tx => {
      const index = await own(tx, access)
      await markAll(tx, index)
      return index.profileId
    })
    return cleanup(profileId)
  }

  async function* exportPhotos(access: Access) {
    for (const { photoId } of await list(access)) yield await read(access, photoId)
  }

  // Uso interno del servidor. No recibe una identidad ni un destino del cliente.
  async function retryPending() {
    for (const id of await store.run(pendingProfiles)) await cleanup(id)
    return { pendingProfiles: (await store.run(pendingProfiles)).length }
  }

  return { reserve, checkConfirmation, confirm, list, read, exportPhotos, remove, eraseAll, retryPending }
}
