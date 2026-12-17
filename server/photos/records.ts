import type { ISODate } from '../../src/contracts'
import { validDate } from '../../src/progress/core'
import type { Entry, Scope } from '../../src/progress/types'
import { accountKey, familyOf, identifyExisting } from '../accounts/model'
import { Denied, type Access, type Tx } from '../port'

export type PhotoEntry = Scope & Extract<Entry, { kind: 'photo' }>
export type PhotoDeleteResult = 'deleted' | 'absent' | 'unverified' | 'failed' | 'timeout'
export type Row = {
  photoId: string
  date: ISODate
  state: 'reserved' | 'uploading' | 'ready' | 'deleting'
  // Caducidad de la reserva o límite de una escritura que aún podría llegar.
  until: number
  digest?: string
  putUncertain?: true
  lastDelete?: Exclude<PhotoDeleteResult, 'deleted'>
}
export type PhotoIndex = Scope & { erasing: boolean; rows: Row[] }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const validId = (value: string) => typeof value === 'string' && uuid.test(value)
const key = (id: string) => 'photos:' + id
const workKey = 'photos:pending'
export const missing = () => new Denied('La foto no está disponible.', 404)
export const changed = () => new Denied('La foto cambió. Vuelve a consultar tu historial.', 409)

export function reference({ profileId, familyId }: Scope, { date, photoId }: Row): PhotoEntry {
  return { profileId, familyId, kind: 'photo', date, photoId }
}

export function find(index: PhotoIndex, photoId: string) {
  const row = index.rows.find(item => item.photoId === photoId)
  if (!row) throw missing()
  return row
}

export async function load(tx: Tx, profileId: string) {
  if (!validId(profileId)) throw new Denied('Perfil de fotos inválido.')
  const index = await tx.get<PhotoIndex>(key(profileId))
  if (index && (index.profileId !== profileId || !validId(index.familyId) ||
      index.rows.some(row => !validId(row.photoId) || !validDate(row.date) || !Number.isSafeInteger(row.until)) ||
      new Set(index.rows.map(row => row.photoId)).size !== index.rows.length)) {
    throw new Denied('No se pudo verificar el índice de fotos.', 409)
  }
  return index
}

async function photoAccount(tx: Tx, access: Access, includeInactive: boolean) {
  const actor = await identifyExisting(tx, access)
  const age = actor?.snapshot.answers.age
  // La autorización general para adolescentes no habilita las fotos del piloto.
  if (!actor || (actor.status !== 'active' && !(includeInactive && actor.status === 'inactive')) ||
      age === undefined || !Number.isInteger(age) || age < 18 || age > 110) {
    throw new Denied(includeInactive ? 'La exportación requiere una cuenta adulta.' : 'Las fotos requieren una cuenta adulta activa.')
  }
  const profileId = actor.snapshot.profile.id
  const { familyId, role, status } = actor
  if (!familyId || !validId(familyId)) throw new Denied('No se pudo verificar el grupo.')
  let householdId: string | undefined
  if (status === 'active') {
    const family = await familyOf(tx, actor)
    const [member, duplicate] = family.members.filter(row => row.id === profileId)
    if (!member || duplicate || member.role !== role || !member.householdId ||
        family.households.filter(row => row.id === member.householdId).length !== 1) {
      throw new Denied('Se requiere una membresía activa.')
    }
    householdId = member.householdId
  }
  const index = await load(tx, profileId)
  // Salir conserva familyId. Un índice que corresponde a otro grupo requiere revisión.
  if (index && index.familyId !== familyId) throw new Denied('No se pudo verificar el grupo.')
  return {
    index: index ?? { profileId, familyId, erasing: false, rows: [] },
    scope: { profileId, familyId, householdId, role, status },
  }
}

export async function own(tx: Tx, access: Access): Promise<PhotoIndex> {
  return (await photoAccount(tx, access, false)).index
}

export function ownExport(tx: Tx, access: Access) {
  return photoAccount(tx, access, true)
}

export async function pendingProfiles(tx: Tx) {
  return await tx.get<string[]>(workKey) ?? []
}

// Rotar antes de procesar para que un cierre inesperado no deje al resto esperando.
export async function nextPendingProfile(tx: Tx, visited: ReadonlySet<string>) {
  const queue = await pendingProfiles(tx)
  const offset = queue.findIndex(id => !visited.has(id))
  if (offset === -1) return undefined
  const profileId = queue[offset]
  if (offset !== queue.length - 1) {
    tx.put(workKey, [...queue.slice(0, offset), ...queue.slice(offset + 1), profileId])
  }
  return profileId
}

// La cola contiene solo identificadores internos. Se actualiza en la misma
// transacción que el índice para poder reanudar incluso tras borrar la cuenta.
export async function save(tx: Tx, index: PhotoIndex) {
  const { profileId, rows } = index
  if (rows.length) tx.put(key(profileId), index)
  else tx.remove(key(profileId))
  const pending = rows.some(row => row.state !== 'ready')
  const queue = await pendingProfiles(tx)
  if (pending !== queue.includes(profileId)) {
    tx.put(workKey, pending ? [...queue, profileId] : queue.filter(id => id !== profileId))
  }
}

export function markDeleted(row: Row) {
  if (row.state === 'reserved') row.until = 0
  if (row.state === 'uploading') row.putUncertain = true
  row.state = 'deleting'
  delete row.digest
}

export async function markAll(tx: Tx, index: PhotoIndex) {
  index.erasing = true
  index.rows = index.rows.filter(row => row.state !== 'reserved')
  index.rows.forEach(markDeleted)
  await save(tx, index)
}

/** Solo tras execute(delete) en la misma transacción, con su deletedProfileId. */
export async function stagePhotoErasure(tx: Tx, deletedProfileId: string) {
  const index = await load(tx, deletedProfileId)
  if (await tx.get(accountKey(deletedProfileId))) throw new Denied('La cuenta todavía existe.', 409)
  if (index) await markAll(tx, index)
}
