import { z } from 'zod'
import { authenticated } from '../api'
import { Denied } from '../port'
import type { PhotoFile, progressPhotos } from './index'

const maxBytes = 2 * 1024 * 1024
const maxBase64 = 4 * Math.ceil(maxBytes / 3)
const photoId = z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
const commandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('list') }),
  z.strictObject({ type: z.literal('reserve'), date: z.iso.date(), timeZone: z.string().min(1).max(96).optional() }),
  z.strictObject({ type: z.literal('confirm'), photoId, format: z.enum(['jpeg', 'png']), base64: z.string() }),
  z.strictObject({ type: z.literal('read'), photoId }),
  z.strictObject({ type: z.literal('exportPage'), after: z.strictObject({ date: z.iso.date(), photoId }).optional() }),
  z.strictObject({ type: z.literal('exportFile'), photoId }),
  z.strictObject({ type: z.literal('remove'), photoId }),
  z.strictObject({ type: z.literal('eraseAll'), confirm: z.literal(true) }),
])

type PhotoOperations = Pick<ReturnType<typeof progressPhotos>,
  'list' | 'reserve' | 'checkConfirmation' | 'confirm' | 'read' | 'exportPage' | 'exportFile' | 'remove' | 'eraseAll'>
type Normalize = (file: PhotoFile) => Promise<PhotoFile>

function parse(body: string) {
  // Dejar espacio para la envoltura JSON sin aceptar cuerpos arbitrariamente grandes.
  if (Buffer.byteLength(body) > maxBase64 + 1024) throw new Denied('La solicitud de foto es demasiado grande.', 413)
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    throw new Denied('La solicitud de foto está incompleta.', 400)
  }
  const parsed = commandSchema.safeParse(value)
  if (!parsed.success) throw new Denied('Revisa los datos de la solicitud de foto.', 400)
  return parsed.data
}

function decode(base64: string) {
  if (base64.length > maxBase64) throw new Denied('La foto supera el límite de 2 MiB.', 413)
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length > maxBytes) throw new Denied('La foto supera el límite de 2 MiB.', 413)
  if (!bytes.length || bytes.toString('base64') !== base64)
    throw new Denied('La foto debe usar Base64 canónico.', 400)
  return bytes
}

/** Adaptador privado. La normalización valida, decodifica y vuelve a codificar fuera de Store.run. */
export function createProgressPhotoApi(
  settings: Parameters<typeof authenticated>[0], photos?: PhotoOperations, normalize?: Normalize,
) {
  return authenticated(settings, async (access, body) => {
    if (!photos || !normalize) throw new Denied('Las fotos de progreso no están habilitadas.', 503)
    const cmd = parse(body)
    switch (cmd.type) {
      case 'list': return photos.list(access)
      case 'reserve': return photos.reserve(access, cmd.date, cmd.timeZone)
      case 'confirm': {
        await photos.checkConfirmation(access, cmd.photoId)
        const bytes = decode(cmd.base64)
        const file = await normalize({ format: cmd.format, bytes })
        return photos.confirm(access, cmd.photoId, file)
      }
      case 'exportPage': return photos.exportPage(access, cmd.after)
      case 'read':
      case 'exportFile': {
        const { entry, file } = await photos[cmd.type](access, cmd.photoId)
        return { entry, file: { format: file.format, base64: Buffer.from(file.bytes).toString('base64') } }
      }
      case 'remove': return photos.remove(access, cmd.photoId)
      case 'eraseAll': return photos.eraseAll(access, cmd.confirm)
    }
  })
}
