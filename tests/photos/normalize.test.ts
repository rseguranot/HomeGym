import { crc32, deflateSync } from 'node:zlib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { PhotoFile } from '../../server/photos'
import { normalizeProgressPhoto } from '../../server/photos/normalize'
import { mealImage } from '../../server/providers/meal-photo'

const png = (width = 12, height = 8) =>
  sharp({ create: { width, height, channels: 4, background: { r: 40, g: 70, b: 120, alpha: 0.5 } } }).png().toBuffer()
const jpeg = (width = 12, height = 8) =>
  sharp({ create: { width, height, channels: 3, background: '#284678' } }).jpeg().toBuffer()

function chunk(name: string, payload: Buffer) {
  const body = Buffer.concat([Buffer.from(name, 'ascii'), payload])
  const bytes = Buffer.alloc(payload.length + 12)
  bytes.writeUInt32BE(payload.length)
  body.copy(bytes, 4)
  bytes.writeUInt32BE(crc32(body), bytes.length - 4)
  return bytes
}

async function expectInvalid(file: PhotoFile) {
  await expect(normalizeProgressPhoto(file)).rejects.toMatchObject({
    status: 400, message: 'Revisa el formato y el tamaño de la foto de progreso.',
  })
}

describe('Normalización de fotos de progreso', () => {
  it('aplica la orientación EXIF del JPEG y elimina los metadatos del original', async () => {
    const bytes = await sharp(await jpeg(60, 40)).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    expect((await sharp(bytes).metadata()).orientation).toBe(6)
    const result = await normalizeProgressPhoto({ format: 'jpeg', bytes })
    expect(result.format).toBe('jpeg')
    const meta = await sharp(result.bytes).metadata()
    expect(meta).toMatchObject({ format: 'jpeg', width: 40, height: 60, hasProfile: false })
    expect(meta.exif).toBeUndefined()
    expect(meta.orientation).toBeUndefined()
    expect(mealImage(result).image.format).toBe('jpeg')
  })

  it.each(['jpeg', 'png'] as const)('reduce %s sin deformar y emite bytes reproducibles', async format => {
    const bytes = await (format === 'png' ? png(2560, 640) : jpeg(2560, 640))
    const file = { format, bytes }
    const original = Buffer.from(bytes)
    const first = await normalizeProgressPhoto(file)
    expect(await normalizeProgressPhoto(file)).toEqual(first)
    expect(bytes).toEqual(original)
    expect(await sharp(first.bytes).metadata())
      .toMatchObject({ format, width: 2048, height: 512, hasAlpha: format === 'png' })
    expect(mealImage(first).image.format).toBe(format)
  })

  it('mantiene dimensiones pequeñas y retira los campos de texto de un PNG', async () => {
    const original = await png()
    const text = chunk('tEXt', Buffer.from('Comment\0Dato ficticio', 'latin1'))
    const bytes = Buffer.concat([original.subarray(0, 33), text, original.subarray(33)])
    const result = await normalizeProgressPhoto({ format: 'png', bytes })
    expect(Buffer.from(result.bytes).includes(Buffer.from('Dato ficticio'))).toBe(false)
    expect(await sharp(result.bytes).metadata()).toMatchObject({ width: 12, height: 8, hasAlpha: true })
    expect(mealImage(result).image.format).toBe('png')
  })

  it('reduce un PNG de paleta si la salida en color completo supera 2 MiB', { timeout: 15_000 }, async () => {
    const side = 1408
    let state = 2026
    function nextByte() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state >>> 24
    }
    const header = Buffer.alloc(13)
    header.writeUInt32BE(side)
    header.writeUInt32BE(side, 4)
    header[8] = 8
    header[9] = 3
    const palette = Buffer.alloc(256 * 3)
    for (let i = 0; i < palette.length; i++) palette[i] = nextByte()
    const pixels = Buffer.alloc(side * (side + 1))
    for (let i = 0; i < pixels.length; i++) if (i % (side + 1)) pixels[i] = nextByte()
    const bytes = Buffer.concat([
      (await png()).subarray(0, 8), chunk('IHDR', header), chunk('PLTE', palette),
      chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
    ])
    expect(bytes.byteLength).toBeLessThanOrEqual(2 * 1024 * 1024)
    const result = await normalizeProgressPhoto({ format: 'png', bytes })
    expect(await sharp(result.bytes).metadata()).toMatchObject({ width: 512, height: 512 })
    expect(mealImage(result).image.format).toBe('png')
  })

  it('rechaza imágenes estáticas con contenedor distinto al declarado', async () => {
    const webp = await sharp(await png()).webp().toBuffer()
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')
    for (const bytes of [webp, svg, await jpeg()]) await expectInvalid({ format: 'png', bytes })
    await expectInvalid({ format: 'jpeg', bytes: await png() })
  })

  it('rechaza APNG y JPEG con tomas concatenadas', async () => {
    const original = await png()
    const control = Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])
    const animated = Buffer.concat([original.subarray(0, 33), chunk('acTL', control), original.subarray(33)])
    await expectInvalid({ format: 'png', bytes: animated })
    const frame = await jpeg()
    await expectInvalid({ format: 'jpeg', bytes: Buffer.concat([frame, frame]) })
    const mpf = Buffer.from([0xff, 0xe2, 0, 6, 0x4d, 0x50, 0x46, 0])
    await expectInvalid({ format: 'jpeg', bytes: Buffer.concat([frame.subarray(0, 2), mpf, frame.subarray(2)]) })
  })

  it('rechaza archivos truncados y datos corruptos al decodificar', async () => {
    const original = await png()
    const frame = await jpeg()
    await expectInvalid({ format: 'jpeg', bytes: frame.subarray(0, -2) })
    await expectInvalid({ format: 'png', bytes: original.subarray(0, -1) })
    const broken = Buffer.concat([
      original.subarray(0, 33), chunk('IDAT', Buffer.from('Flujo comprimido inválido')), chunk('IEND', Buffer.alloc(0)),
    ])
    await expectInvalid({ format: 'png', bytes: broken })
  })

  it('rechaza excesos de bytes, dimensiones y píxeles antes de reencodificar', async () => {
    await expectInvalid({ format: 'png', bytes: new Uint8Array(2 * 1024 * 1024 + 1) })
    await expectInvalid({ format: 'jpeg', bytes: new Uint8Array() })
    await expectInvalid({ format: 'png', bytes: await png(8193, 1) })
    await expectInvalid({ format: 'jpeg', bytes: await jpeg(5000, 5000) })
  })
})
