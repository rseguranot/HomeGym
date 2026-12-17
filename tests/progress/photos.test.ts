import { describe, expect, it, vi } from 'vitest'
import { iteratePhotoExport, maxPhotoBytes, parsePhotoExportResponse, parsePhotoResponse, type PhotoCommand } from '../../src/progress/photos'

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

describe('Páginas de exportación del titular', () => {
  const before = { date: '2024-02-28', photoId: '00000000-0000-4000-8000-000000000005' }
  const first = { date: '2024-02-29', photoId }
  const last = { ...first, photoId: otherId }
  const page = { type: 'exportPage' } as const
  const readFile = { type: 'exportFile', photoId } as const

  it('acepta páginas exclusivas por fecha y UUID y proyecta solo fecha e identificador', () => {
    const entries = [{ ...first, profileId: owner.profileId, familyId: owner.familyId }, last]
    expect(parsePhotoExportResponse({ ...page, after: before }, { entries, next: { ...last, ...owner } }))
      .toStrictEqual({ entries: [first, last], next: last })
    expect(parsePhotoExportResponse({ ...page, after: first }, { entries: [last] }))
      .toStrictEqual({ entries: [last] })
    expect(parsePhotoExportResponse({ ...page, after: last }, { entries: [] })).toStrictEqual({ entries: [] })
  })

  it('rechaza páginas que retroceden, repiten la posición o señalan un cursor distinto a la última fila', () => {
    for (const response of [
      { entries: [last, first] }, { entries: [first, first] },
      { entries: [first, { ...first, date: '2024-03-01' }] },
      { entries: [], next: first }, { entries: [first, last], next: first },
      { entries: [first], next: { ...first, date: '2024-03-01' } }, { entries: [first], next: null },
      { entries: [{ ...first, date: '2023-02-29' }] }, { entries: [{ ...first, photoId: 'otra-foto' }] },
    ]) expect(() => parsePhotoExportResponse(page, response)).toThrow()
    expect(() => parsePhotoExportResponse({ ...page, after: first }, { entries: [first, last] })).toThrow()
    expect(() => parsePhotoExportResponse({ ...page, after: last }, { entries: [first] })).toThrow()
    expect(() => parsePhotoExportResponse({ ...page, after: { ...last, date: '2024-04-31' } }, { entries: [] })).toThrow()
  })

  it('admite hasta 25 referencias', () => {
    const entries = Array.from({ length: 26 }, (_, index) => ({
      date: first.date, photoId: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'),
    }))
    expect(parsePhotoExportResponse(page, { entries: entries.slice(0, 25) }).entries).toHaveLength(25)
    expect(() => parsePhotoExportResponse(page, { entries })).toThrow()
  })

  it('decodifica el archivo del ID solicitado sin requerir una membresía en el contrato cliente', async () => {
    const result = parsePhotoExportResponse(readFile, { entry: { ...first, ...owner }, file: { format: 'png', base64: png } })
    expect(result.entry).toStrictEqual(first)
    expect(result.blob.type).toBe('image/png')
    expect(Buffer.from(await result.blob.arrayBuffer()).toString('base64')).toBe(png)
    expect(() => parsePhotoExportResponse(readFile, { entry: last, get file() { throw new Error('archivo leído') } }))
      .toThrow('No se pudo verificar la respuesta de fotos.')
    expect(() => parsePhotoExportResponse(readFile, { entry: first, file: { format: 'jpeg', base64: png } })).toThrow()
    const oversized = Buffer.alloc(maxPhotoBytes + 1).toString('base64')
    expect(() => parsePhotoExportResponse(readFile, { entry: first, file: { format: 'png', base64: oversized } })).toThrow()
  })

  it('propaga la cancelación de la página o el archivo', () => {
    const controller = new AbortController()
    const reason = new DOMException('Cambió la sesión.', 'AbortError')
    const response = { entry: first, get file() {
      controller.abort(reason)
      return { format: 'png', base64: png }
    } }
    expect(() => parsePhotoExportResponse(readFile, response, controller.signal)).toThrow(reason)
    expect(() => parsePhotoExportResponse(page, { entries: [] }, controller.signal)).toThrow(reason)
  })
})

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

describe('Lectura individual para exportación', () => {
  const first = { ...entry, kind: 'photo' as const }
  const second = { ...first, photoId: otherId, date: '2024-03-01' }
  const blob = new Blob([Buffer.from(png, 'base64')], { type: 'image/png' })
  const source = () => ({
    list: vi.fn(async () => [first, second]),
    read: vi.fn(async (id: string) => ({ entry: id === photoId ? first : second, blob })),
  })

  it('lista una vez, entrega una foto por avance y detiene las lecturas al cerrar el iterador', async () => {
    const client = source()
    const { signal } = new AbortController()
    const iterator = iteratePhotoExport(client, owner, signal)
    expect(client.list).not.toHaveBeenCalled()
    expect(await iterator.next()).toEqual({ done: false, value: { entry: first, blob } })
    expect(client.list).toHaveBeenCalledExactlyOnceWith(owner, signal)
    expect(client.read).toHaveBeenCalledExactlyOnceWith(photoId, owner, signal)
    await iterator.return()
    expect((await iterator.next()).done).toBe(true)
    expect(client.read).toHaveBeenCalledTimes(1)
  })

  it('rechaza una respuesta tardía cuando cambia la sesión en medio de una lectura', async () => {
    const client = source()
    const controller = new AbortController()
    const reason = new DOMException('Cambió la sesión.', 'AbortError')
    const iterator = iteratePhotoExport(client, owner, controller.signal)
    await iterator.next()
    client.read.mockImplementationOnce(async () => {
      controller.abort(reason)
      return { entry: second, blob }
    })
    await expect(iterator.next()).rejects.toBe(reason)
    expect((await iterator.next()).done).toBe(true)
  })

  it('al cancelar entre fotos evita nuevas lecturas y propaga una denegación del servidor', async () => {
    const client = source()
    const controller = new AbortController()
    const iterator = iteratePhotoExport(client, owner, controller.signal)
    await iterator.next()
    controller.abort()
    await expect(iterator.next()).rejects.toMatchObject({ name: 'AbortError' })
    expect(client.read).toHaveBeenCalledTimes(1)
    const denial = Object.assign(new Error('Se requiere una membresía activa.'), { status: 403 })
    client.read.mockRejectedValueOnce(denial)
    await expect(iteratePhotoExport(client, owner, new AbortController().signal).next()).rejects.toBe(denial)
  })

  it('verifica la fecha, el titular y el tamaño de cada entrega frente al listado inicial', async () => {
    for (const result of [
      { entry: { ...first, date: second.date }, blob },
      { entry: { ...first, familyId: otherId }, blob },
      { entry: second, blob },
      { entry: first, blob: new Blob([new Uint8Array(maxPhotoBytes + 1)], { type: 'image/png' }) },
    ]) {
      const client = source()
      client.read.mockResolvedValueOnce(result)
      await expect(iteratePhotoExport(client, owner, new AbortController().signal).next()).rejects.toThrow()
    }
  })
})
