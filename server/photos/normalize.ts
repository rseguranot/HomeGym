import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { Denied } from '../port'
import { mealImage } from '../providers/meal-photo'
import type { PhotoFile } from './index'

const maxBytes = 2 * 1024 * 1024
const maxInputSide = 8192
const maxInputPixels = 24_000_000
const maxOutputSide = 2048
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function staticPng(data: Buffer) {
  if (!data.subarray(0, 8).equals(pngSignature)) return false
  for (let i = 8; i + 12 <= data.length;) {
    const length = data.readUInt32BE(i)
    const end = i + 8 + length
    if (end + 4 > data.length || crc32(data.subarray(i + 4, end)) !== data.readUInt32BE(end)) return false
    const kind = data.toString('latin1', i + 4, i + 8)
    if (i === 8 && (kind !== 'IHDR' || length !== 13)) return false
    if (kind === 'acTL' || kind === 'fcTL' || kind === 'fdAT') return false
    if (kind === 'IEND') return length === 0 && end + 4 === data.length
    i = end + 4
  }
  return false
}

function staticJpeg(data: Buffer) {
  if (data[0] !== 0xff || data[1] !== 0xd8) return false
  let scan = false
  let frame = false
  for (let i = 2; i < data.length;) {
    if (data[i++] !== 0xff) return false
    while (data[i] === 0xff) i++
    const marker = data[i++]
    if (marker === 0xd9) return scan && i === data.length
    if (marker === 0x00 || marker === 0xd8 || i + 2 > data.length) return false
    const size = data.readUInt16BE(i)
    if (size < 2 || i + size > data.length) return false
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (frame) return false
      frame = true
    }
    // MPO usa APP2 para indexar varias tomas. JPEG puede tener datos EXIF o ICC normales.
    if (marker === 0xe2 && size >= 6 && data.toString('latin1', i + 2, i + 6) === 'MPF\0') return false
    i += size
    if (marker !== 0xda) continue
    if (!frame) return false
    scan = true
    // Una pasada puede tener bytes FF escapados o marcadores de reinicio.
    for (;;) {
      i = data.indexOf(0xff, i)
      if (i < 0) return false
      let nextIndex = i + 1
      while (data[nextIndex] === 0xff) nextIndex++
      const next = data[nextIndex]
      if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break
      i = nextIndex + 1
    }
  }
  return false
}

/** Decodifica la foto original y entrega una imagen estática sin metadatos del usuario. */
export async function normalizeProgressPhoto(file: PhotoFile): Promise<PhotoFile> {
  try {
    const { format, bytes } = file
    if ((format !== 'jpeg' && format !== 'png') || !(bytes instanceof Uint8Array) ||
        !bytes.byteLength || bytes.byteLength > maxBytes) throw new Error()
    const input = Buffer.from(bytes)
    if (!(format === 'png' ? staticPng(input) : staticJpeg(input))) throw new Error()

    const source = sharp(input, { failOn: 'warning', limitInputPixels: maxInputPixels })
    const { width, height, format: decodedFormat, pages } = await source.metadata()
    if (!width || !height || width > maxInputSide || height > maxInputSide ||
        width * height > maxInputPixels || decodedFormat !== format || (pages ?? 1) !== 1) throw new Error()

    const encode = (side: number) => {
      const image = source.clone().autoOrient().toColourspace('srgb')
        .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
      return (format === 'png' ? image.png() : image.jpeg({ quality: 85 })).toBuffer()
    }
    let output = await encode(maxOutputSide)
    // Un PNG de alta entropía puede exceder el límite aun después de reducir sus dimensiones.
    if (output.byteLength > maxBytes) output = await encode(512)
    const { image } = mealImage({ format, bytes: output })
    return { format: image.format, bytes: image.source.bytes }
  } catch {
    throw new Denied('Revisa el formato y el tamaño de la foto de progreso.', 400)
  }
}
