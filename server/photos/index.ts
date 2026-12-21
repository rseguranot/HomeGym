import { createHash, randomUUID } from 'node:crypto'
import type { ISODate } from '../../src/contracts'
import { byDate, validDate } from '../../src/progress/core'
import { Denied, type Access, type Store } from '../port'
import { mealImage as validateContainer } from '../providers/meal-photo'
import {
  changed, find, load, markAll, markDeleted, missing, nextPendingProfile, own, ownExport, pendingProfiles, reference, save,
  type PhotoDeleteResult, type PhotoEntry, type PhotoIndex, type Row,
} from './records'

export { stagePhotoErasure, type PhotoEntry } from './records'

export type PhotoFile = { format: 'jpeg' | 'png'; bytes: Uint8Array }
type Target<Action extends string> = {
  key: string
  tags: { hgProfileId: string; hgPhotoId: string; hgAction: Action }
}
export type PhotoDeleteOptions = Readonly<{ deadline?: number; abortSignal?: AbortSignal }>

export interface PhotoTransport {
  put(request: Target<'PutObject'> & {
    file: PhotoFile; deadline: number; IfNoneMatch: '*'; ServerSideEncryption: 'AES256'
  }): Promise<void>
  get(request: Target<'GetObject'>): Promise<PhotoFile>
  delete(request: Target<'DeleteObject'>, options?: PhotoDeleteOptions): Promise<void>
}

export interface PhotoCleanupTransport extends PhotoTransport {
  /** 'deleted' confirma que había un objeto y se eliminó. Requiere un solo PUT por clave. */
  deleteIfPresent?(request: Target<'DeleteObject'>, options?: PhotoDeleteOptions): Promise<'deleted' | 'absent'>
}

export type PhotoCleanupBudget = { maxProfiles?: number; maxDeletes?: number; deadline?: number; abortSignal?: AbortSignal }
type PhotoIndexOptions = { cleanup?: 'immediate' | 'deferred' }
type ExportReference = { date: string; photoId: string }
const exportPageSize = 25
type CleanupBudget = { deletesLeft: number; deadline: number; abortSignal?: AbortSignal }
const reservationMs = 15 * 60_000
const writeMs = 60_000
const cleanupMs = 45_000
const deleteMs = 15_000
const commitMarginMs = 5_000
const unavailable = () => new Denied('No se pudo completar la operación con la foto.', 503)
const digest = (file: PhotoFile) => createHash('sha256').update(file.bytes).digest('hex')

function checkReservation(index: PhotoIndex, row: Row, now: number) {
  if (index.erasing) throw changed()
  if (row.state === 'deleting' || (row.state === 'reserved' && row.until <= now)) {
    throw new Denied('La reserva de la foto ya no está disponible.', 410)
  }
  if (row.state !== 'reserved') throw changed()
}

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

function compareExport(left: ExportReference, right: ExportReference) {
  return byDate(left, right) || (left.photoId < right.photoId ? -1 : left.photoId > right.photoId ? 1 : 0)
}

function exportReference({ date, photoId }: ExportReference): ExportReference {
  return { date, photoId }
}

/** Ejecutar sobre el Store raíz. El transporte nunca corre dentro de una transacción reintentable. */
export function progressPhotos(
  store: Store, transport: PhotoCleanupTransport, clock = Date.now, { cleanup: mode = 'immediate' }: PhotoIndexOptions = {},
) {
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
  async function deleteBeforeDeadline(
    request: Target<'DeleteObject'>, uncertain: boolean, deadline: number, callerSignal?: AbortSignal,
  ): Promise<PhotoDeleteResult> {
    if (clock() >= deadline) return 'timeout'
    if (callerSignal?.aborted) return 'failed'
    const controller = new AbortController()
    const abortSignal = callerSignal ? AbortSignal.any([callerSignal, controller.signal]) : controller.signal
    const options = Object.freeze({ deadline, abortSignal })
    let onAbort!: () => void
    const interruption = new Promise<PhotoDeleteResult>(resolve => {
      onAbort = () => resolve(controller.signal.aborted || clock() >= deadline ? 'timeout' : 'failed')
      abortSignal.addEventListener('abort', onAbort, { once: true })
    })
    const timer = setTimeout(() => controller.abort(), deadline - clock())
    try {
      const deletion = (async (): Promise<PhotoDeleteResult> => {
        if (clock() >= deadline) return 'timeout'
        if (abortSignal.aborted) return 'failed'
        if (uncertain && transport.deleteIfPresent)
          return transport.deleteIfPresent(request, options)
        await transport.delete(request, options)
        // El DELETE anterior puede responder igual si la escritura aún no llegó.
        return uncertain ? 'unverified' : 'deleted'
      })()
      const result = await Promise.race([interruption, deletion])
      // El reloj puede alcanzar el límite antes de que se ejecute el temporizador.
      if (controller.signal.aborted || clock() >= deadline) {
        controller.abort()
        return 'timeout'
      }
      return abortSignal.aborted ? 'failed' : result
    } catch {
      const expired = controller.signal.aborted || clock() >= deadline
      if (expired) controller.abort()
      return expired ? 'timeout' : 'failed'
    } finally {
      clearTimeout(timer)
      abortSignal.removeEventListener('abort', onAbort)
    }
  }

  async function cleanup(
    profileId: string, only?: string, budget: CleanupBudget = { deletesLeft: 8, deadline: clock() + 20_000 },
    perProfile = budget.deletesLeft,
  ) {
    const now = clock()
    const candidates = await store.run(async tx => {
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
        (!only || row.photoId === only)).slice(0, Math.min(budget.deletesLeft, perProfile))
    })
    for (const { photoId, until, putUncertain } of candidates) {
      const now = clock()
      const deadline = Math.min(budget.deadline - commitMarginMs, now + deleteMs)
      if (deadline <= now || !budget.deletesLeft || budget.abortSignal?.aborted) break
      budget.deletesLeft--
      // Los retiros guardados antes del marcador conservaban el plazo positivo del PUT.
      const uncertain = putUncertain === true || until > 0
      const result = await deleteBeforeDeadline(
        target(profileId, photoId, 'DeleteObject'), uncertain, deadline, budget.abortSignal,
      )
      await store.run(async tx => {
        const index = await load(tx, profileId)
        if (!index) return
        const row = index.rows.find(item => item.photoId === photoId && item.state === 'deleting')
        if (!row) return
        index.rows = index.rows.filter(item => item !== row)
        // Un fallo no debe bloquear las demás fotos de este perfil en la próxima pasada.
        if (result !== 'deleted') {
          row.lastDelete = result
          index.rows.push(row)
        }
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
      checkReservation(index, row, clock())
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
      checkReservation(index, row, now)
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
          if (written) {
            row.until = 0
            delete row.putUncertain
          }
        } else {
          // El limpiador pudo terminar mientras llegaba una confirmación tardía.
          index.rows.push({
            photoId, date: claim.entry.date, state: 'deleting', until: 0,
            ...(!written && { putUncertain: true }),
          })
        }
        await save(tx, index)
      })
      if (written && mode === 'immediate') await cleanup(profileId, photoId)
      throw written && error instanceof Denied ? error : unavailable()
    }
    if (previous && mode === 'immediate') await cleanup(profileId, previous)
    return claim.entry
  }

  async function list(access: Access) {
    return store.run(async tx => {
      const index = await own(tx, access)
      return index.rows.filter(row => row.state === 'ready').map(row => reference(index, row)).sort(byDate)
    })
  }

  async function readBytes(entry: PhotoEntry, checksum: string) {
    try {
      const file = validated(await transport.get(target(entry.profileId, entry.photoId, 'GetObject')))
      if (digest(file) !== checksum) throw unavailable()
      return file
    } catch {
      throw unavailable()
    }
  }

  async function read(access: Access, photoId: string) {
    const check = () => store.run(async tx => ready(await own(tx, access), photoId))
    const { entry, checksum } = await check()
    const file = await readBytes(entry, checksum)
    // La cuenta pudo salir del grupo o borrar la foto mientras llegaban los bytes.
    const current = await check()
    if (current.entry.profileId !== entry.profileId || current.entry.familyId !== entry.familyId ||
        current.checksum !== checksum) throw changed()
    return { entry, file }
  }

  async function exportPage(access: Access, after?: ExportReference) {
    return store.run(async tx => {
      const { index } = await ownExport(tx, access)
      const rows = index.erasing ? [] : index.rows.filter(row => row.state === 'ready' && row.digest &&
        (!after || compareExport(row, after) > 0)).sort(compareExport)
      const entries = rows.slice(0, exportPageSize).map(exportReference)
      return rows.length > exportPageSize ? { entries, next: entries[entries.length - 1] } : { entries }
    })
  }

  async function exportFile(access: Access, photoId: string) {
    const check = () => store.run(async tx => {
      const { index, scope } = await ownExport(tx, access)
      if (index.erasing) throw missing()
      return { ...ready(index, photoId), scope }
    })
    const before = await check()
    const file = await readBytes(before.entry, before.checksum)
    const current = await check()
    const { profileId, familyId, householdId, role, status } = before.scope
    if (current.scope.profileId !== profileId || current.scope.familyId !== familyId ||
        current.scope.householdId !== householdId || current.scope.role !== role || current.scope.status !== status ||
        current.entry.date !== before.entry.date || current.checksum !== before.checksum) throw changed()
    return { entry: exportReference(before.entry), file }
  }

  async function remove(access: Access, photoId: string) {
    const { profileId, pending } = await store.run(async tx => {
      const index = await own(tx, access)
      const row = find(index, photoId)
      const pending = row.state !== 'reserved'
      if (!pending) index.rows = index.rows.filter(item => item !== row)
      else markDeleted(row)
      await save(tx, index)
      return { profileId: index.profileId, pending }
    })
    return mode === 'deferred' ? { pending } : cleanup(profileId, photoId)
  }

  async function eraseAll(access: Access, confirmed: true) {
    if (confirmed !== true) throw new Denied('Confirma el borrado de las fotos.', 400)
    const { profileId, pending } = await store.run(async tx => {
      const index = await own(tx, access)
      await markAll(tx, index)
      return { profileId: index.profileId, pending: index.rows.length > 0 }
    })
    return mode === 'deferred' ? { pending } : cleanup(profileId)
  }

  async function* exportPhotos(access: Access) {
    for (const { photoId } of await list(access)) yield await read(access, photoId)
  }

  // Uso interno del servidor. No recibe una identidad ni un destino del cliente.
  async function retryPending({
    maxProfiles = 8, maxDeletes = 8, deadline = clock() + cleanupMs, abortSignal,
  }: PhotoCleanupBudget = {}) {
    if (![maxProfiles, maxDeletes].every(value => Number.isSafeInteger(value) && value > 0) ||
        !Number.isSafeInteger(deadline)) throw new Error('Presupuesto de limpieza inválido.')
    const budget: CleanupBudget = { deadline, abortSignal, deletesLeft: maxDeletes }
    const visited = new Set<string>()
    while (!abortSignal?.aborted && visited.size < maxProfiles && budget.deletesLeft && clock() < deadline - commitMarginMs) {
      const id = await store.run(tx => nextPendingProfile(tx, visited))
      if (!id) break
      visited.add(id)
      await cleanup(id, undefined, budget, 1)
    }
    return { pendingProfiles: (await store.run(pendingProfiles)).length }
  }

  return { reserve, checkConfirmation, confirm, list, read, exportPhotos, exportPage, exportFile, remove, eraseAll, retryPending }
}
