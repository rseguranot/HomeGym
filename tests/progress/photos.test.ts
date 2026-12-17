import { describe, expect, it } from 'vitest'
import { maxPhotoBytes, parsePhotoResponse, type PhotoCommand } from '../../src/progress/photos'

const owner = {
  profileId: '00000000-0000-4000-8000-000000000001',
  familyId: '00000000-0000-4000-8000-000000000002',
}
const photoId = '00000000-0000-4000-8000-000000000003'
const otherId = '00000000-0000-4000-8000-000000000004'
const entry = { ...owner, photoId, date: '2024-02-29', kind: 'photo' }
const read = { type: 'read', photoId } as const
// Imágenes sintéticas de un píxel.
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC'
const jpeg = '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/' +
  '2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/' +
  'wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/' +
  '8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z'

describe('Contrato privado de fotos de progreso', () => {
  it('valida la lista, la reserva y la confirmación y proyecta únicamente los campos públicos de la referencia', () => {
    const wire = { ...entry, key: 'ruta interna' }
    expect(parsePhotoResponse({ type: 'list' }, [wire], owner)).toStrictEqual([entry])
    expect(parsePhotoResponse({ type: 'list' }, [], owner)).toEqual([])
    expect(parsePhotoResponse({ type: 'reserve', date: entry.date }, wire, owner)).toStrictEqual(entry)
    expect(parsePhotoResponse({ type: 'confirm', photoId, format: 'png', base64: png }, wire, owner)).toStrictEqual(entry)
  })

  it('rechaza referencias ajenas, UUID inválidos, fechas imposibles y duplicados', () => {
    for (const change of [
      { profileId: otherId }, { familyId: otherId }, { photoId: photoId + '\n' }, { photoId: 'sin UUID' },
      { photoId: photoId.replace('-4000-', '-3000-') }, { date: '2023-02-29' }, { kind: 'weight' },
    ]) expect(() => parsePhotoResponse({ type: 'list' }, [entry, { ...entry, ...change }], owner)).toThrow()
    expect(() => parsePhotoResponse({ type: 'list' }, [entry, entry], owner)).toThrow()
    expect(() => parsePhotoResponse({ type: 'list' }, [], { ...owner, profileId: '' })).toThrow()
  })

  it('exige la fecha de la reserva y el identificador solicitado al leer o confirmar', () => {
    expect(() => parsePhotoResponse({ type: 'reserve', date: '2024-03-01' }, entry, owner)).toThrow()
    expect(() => parsePhotoResponse({ type: 'confirm', photoId: otherId, format: 'png', base64: png }, entry, owner)).toThrow()
    expect(() => parsePhotoResponse(read, { entry: { ...entry, photoId: otherId }, file: { format: 'png', base64: png } }, owner))
      .toThrow()
    const response = { entry: { ...entry, profileId: otherId }, get file() { throw new Error('archivo leído') } }
    expect(() => parsePhotoResponse(read, response, owner)).toThrow('No se pudo verificar')
  })

  it.each([['png', png], ['jpeg', jpeg]] as const)('decodifica %s a Blob con el tipo MIME y bytes exactos', async (format, base64) => {
    const result = parsePhotoResponse(read, { entry, file: { format, base64 } }, owner)
    expect(result.entry).toStrictEqual(entry)
    expect(result.blob.type).toBe('image/' + format)
    expect(Buffer.from(await result.blob.arrayBuffer()).toString('base64')).toBe(base64)
  })

  it('rechaza Base64 no canónico, archivos truncados y tipos o firmas incompatibles', () => {
    for (const [format, base64] of [
      ['png', ''], ['png', '%%%%'], ['png', png + '\n'], ['png', png.slice(0, -4)],
      ['jpeg', jpeg.replace(/Z$/, 'a')], ['jpeg', png], ['png', jpeg], ['svg', png], ['png', 'PHN2Zz4='],
    ]) expect(() => parsePhotoResponse(read, { entry, file: { format, base64 } }, owner)).toThrow()
  })

  it('rechaza cuerpos que exceden 2 MiB incluso si su Base64 cabe en el límite de caracteres', () => {
    const base64 = Buffer.alloc(maxPhotoBytes + 1).toString('base64')
    expect(base64.length).toBe(4 * Math.ceil(maxPhotoBytes / 3))
    expect(() => parsePhotoResponse(read, { entry, file: { format: 'png', base64 } }, owner)).toThrow()
    expect(() => parsePhotoResponse(read, { entry, file: { format: 'png', base64: base64 + 'AAAA' } }, owner)).toThrow()
  })

  it('conserva el estado del borrado pendiente y rechaza respuestas de error como resultados válidos', () => {
    const remove: PhotoCommand = { type: 'remove', photoId }
    expect(parsePhotoResponse(remove, { pending: true }, owner)).toEqual({ pending: true })
    expect(parsePhotoResponse({ type: 'eraseAll', confirm: true }, { pending: false }, owner)).toEqual({ pending: false })
    expect(() => parsePhotoResponse(remove, { error: 'Respuesta ajena' }, owner)).toThrow('No se pudo verificar')
    expect(() => parsePhotoResponse(remove, { pending: 0 }, owner)).toThrow()
  })

  it('propaga la cancelación antes de decodificar y antes de devolver el Blob', () => {
    const controller = new AbortController()
    const reason = new Error('Cambió la selección')
    const response = { entry, get file() {
      controller.abort(reason)
      return { format: 'png', base64: png }
    } }
    expect(() => parsePhotoResponse(read, response, owner, controller.signal)).toThrow(reason)
    expect(() => parsePhotoResponse(read, undefined, owner, controller.signal)).toThrow(reason)
  })
})
