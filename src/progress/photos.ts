import { validDate } from './core'
import type { Entry, Scope } from './types'

export type PhotoReference = Readonly<Scope & Extract<Entry, { kind: 'photo' }>>
export type PhotoFormat = 'jpeg' | 'png'
export type PhotoCommand =
  | { type: 'list' }
  | { type: 'reserve'; date: string; timeZone?: string }
  | { type: 'confirm'; photoId: string; format: PhotoFormat; base64: string }
  | { type: 'read'; photoId: string }
  | { type: 'remove'; photoId: string }
  | { type: 'eraseAll'; confirm: true }

type Deletion = { pending: boolean }
export type PhotoResponses = {
  list: readonly PhotoReference[]
  reserve: PhotoReference
  confirm: PhotoReference
  read: { entry: PhotoReference; blob: Blob }
  remove: Deletion
  eraseAll: Deletion
}

export const maxPhotoBytes = 2 * 1024 * 1024
const maxBase64 = 4 * Math.ceil(maxPhotoBytes / 3)
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 36 && uuid.test(value)
const invalid = () => new Error('No se pudo verificar la respuesta de fotos.')

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
  return value as Record<string, unknown>
}

function reference(value: unknown, owner: Scope): PhotoReference {
  const { kind, photoId, date, profileId, familyId } = object(value)
  if (kind !== 'photo' || !validId(photoId) || typeof date !== 'string' || !validDate(date) ||
      profileId !== owner.profileId || familyId !== owner.familyId) throw invalid()
  return { kind, photoId, date, profileId: owner.profileId, familyId: owner.familyId }
}

const pngHeader = '\x89PNG\r\n\x1a\n\0\0\0\rIHDR'
const pngEnd = '\0\0\0\0IEND\xae\x42\x60\x82'

function decodeFile(value: unknown, signal?: AbortSignal): Blob {
  const { format, base64 } = object(value)
  if ((format !== 'jpeg' && format !== 'png') ||
      typeof base64 !== 'string' || !base64.length || base64.length > maxBase64) throw invalid()
  let bytes: string
  try {
    bytes = atob(base64)
  } catch {
    throw invalid()
  }
  if (!bytes.length || bytes.length > maxPhotoBytes || btoa(bytes) !== base64) throw invalid()
  // El servidor valida el contenedor completo. Aquí se comprueba el formato antes de entregar el Blob.
  const matches = format === 'png'
    ? bytes.startsWith(pngHeader) && bytes.endsWith(pngEnd) && bytes.length >= 45
    : bytes.startsWith('\xff\xd8\xff') && bytes.endsWith('\xff\xd9') && bytes.length > 5
  if (!matches) throw invalid()
  const data = Uint8Array.from(bytes, byte => byte.charCodeAt(0))
  signal?.throwIfAborted()
  return new Blob([data], { type: 'image/' + format })
}

/** Recibe el JSON exitoso ya analizado y el ámbito de la cuenta que inició la operación. */
export function parsePhotoResponse<C extends PhotoCommand>(command: C, value: unknown, owner: Readonly<Scope>,
  signal?: AbortSignal): PhotoResponses[C['type']]
export function parsePhotoResponse(command: PhotoCommand, value: unknown, owner: Readonly<Scope>,
  signal?: AbortSignal): PhotoResponses[keyof PhotoResponses] {
  signal?.throwIfAborted()
  if (!validId(owner.profileId) || !validId(owner.familyId)) throw invalid()
  switch (command.type) {
    case 'list': {
      if (!Array.isArray(value) || value.length > 1000) throw invalid()
      const entries = Array.from(value, item => reference(item, owner))
      if (new Set(entries.map(entry => entry.photoId)).size !== entries.length) throw invalid()
      return entries
    }
    case 'reserve': {
      const entry = reference(value, owner)
      if (entry.date !== command.date) throw invalid()
      return entry
    }
    case 'confirm': {
      const entry = reference(value, owner)
      if (entry.photoId !== command.photoId) throw invalid()
      return entry
    }
    case 'read': {
      const response = object(value)
      const entry = reference(response.entry, owner)
      if (entry.photoId !== command.photoId) throw invalid()
      return { entry, blob: decodeFile(response.file, signal) }
    }
    case 'remove':
      if (!validId(command.photoId)) throw invalid()
      return deletion(value)
    case 'eraseAll':
      return deletion(value)
  }
}

function deletion(value: unknown): Deletion {
  const { pending } = object(value)
  if (typeof pending !== 'boolean') throw invalid()
  return { pending }
}

export type PhotoExportSource = {
  list(owner: Readonly<Scope>, signal: AbortSignal): Promise<PhotoResponses['list']>
  read(photoId: string, owner: Readonly<Scope>, signal: AbortSignal): Promise<PhotoResponses['read']>
}

/** El llamador cancela la señal al cambiar de sesión o abandonar la exportación. */
export async function* iteratePhotoExport(source: PhotoExportSource, owner: Readonly<Scope>, signal: AbortSignal):
  AsyncGenerator<PhotoResponses['read'], void, void> {
  signal.throwIfAborted()
  const scope = Object.freeze({ profileId: owner.profileId, familyId: owner.familyId })
  if (!validId(scope.profileId) || !validId(scope.familyId)) throw invalid()
  const listed = await source.list(scope, signal)
  const entries = parsePhotoResponse({ type: 'list' }, listed, scope, signal)
  for (const expected of entries) {
    signal.throwIfAborted()
    const { entry: rawEntry, blob } = await source.read(expected.photoId, scope, signal)
    signal.throwIfAborted()
    const entry = reference(rawEntry, scope)
    if (entry.photoId !== expected.photoId || entry.date !== expected.date ||
        !(blob instanceof Blob) || !blob.size || blob.size > maxPhotoBytes ||
        (blob.type !== 'image/jpeg' && blob.type !== 'image/png')) throw invalid()
    yield { entry, blob }
  }
}
