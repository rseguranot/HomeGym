import { crc32 } from 'node:zlib'
import { Denied } from '../port'

export type MealPhoto = { format: 'jpeg' | 'png'; bytes: Uint8Array }
const maxBytes = 2 * 1024 * 1024
const maxSide = 2048
const validSide = (n: number) => n > 0 && n <= maxSide

// Solo contenedores estáticos con dimensiones acotadas y sin campos libres de
// texto, comentarios o EXIF. La captura debe entregar la foto ya normalizada.
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const pngChunks = new Set(['PLTE', 'tRNS', 'sRGB', 'gAMA', 'cHRM', 'pHYs'])

function validPng(data: Buffer) {
  if (!data.subarray(0, 8).equals(signature)) return false
  let pixels = false
  for (let i = 8; i + 12 <= data.length;) {
    const length = data.readUInt32BE(i)
    const end = i + 8 + length
    if (end + 4 > data.length || crc32(data.subarray(i + 4, end)) !== data.readUInt32BE(end)) return false
    const name = data.toString('latin1', i + 4, i + 8)
    if (i === 8) {
      if (name !== 'IHDR' || length !== 13 ||
          !validSide(data.readUInt32BE(i + 8)) || !validSide(data.readUInt32BE(i + 12))) return false
    } else if (name === 'IDAT') {
      if (length) pixels = true
    } else if (name === 'IEND') {
      return pixels && length === 0 && end + 4 === data.length
    } else if (!pngChunks.has(name)) return false
    i = end + 4
  }
  return false
}

function validJpeg(data: Buffer) {
  if (data[0] !== 0xff || data[1] !== 0xd8) return false
  let frame = false
  let scan = false
  let i = 2
  while (i < data.length) {
    if (data[i++] !== 0xff) return false
    while (data[i] === 0xff) i++
    const marker = data[i++]
    if (marker === 0xd9) return scan && i === data.length
    if (i + 2 > data.length) return false
    const size = data.readUInt16BE(i)
    const end = i + size
    if (size < 2 || end > data.length) return false
    if (marker === 0xe0) {
      if (size !== 16 || data.toString('latin1', i + 2, i + 7) !== 'JFIF\0') return false
    } else if (marker === 0xc0 || marker === 0xc2) {
      if (frame || size < 11 || size !== 8 + 3 * data[i + 7] ||
          !validSide(data.readUInt16BE(i + 3)) || !validSide(data.readUInt16BE(i + 5))) return false
      frame = true
    } else if (marker === 0xda) {
      if (!frame || size < 8 || size !== 6 + 2 * data[i + 2]) return false
      scan = true
      // Saltar los datos de la pasada, incluidos escapes y reinicios.
      i = end
      do {
        i = data.indexOf(0xff, i)
        if (i < 0) return false
        const next = data[i + 1]
        if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) {
          if (i === end) return false
          break
        }
        i += 2
      } while (i < data.length)
      continue
    } else if (marker !== 0xdb && marker !== 0xc4 && marker !== 0xdd) return false
    i = end
  }
  return false
}

export function mealImage(photo: MealPhoto) {
  const invalid = () => new Denied('Revisa el formato y el tamaño de la foto de comida.', 400)
  if (!photo) throw invalid()
  const { format, bytes } = photo
  if ((format !== 'jpeg' && format !== 'png') || !(bytes instanceof Uint8Array) ||
      !bytes.byteLength || bytes.byteLength > maxBytes ||
      Object.keys(photo).some(key => key !== 'bytes' && key !== 'format')) throw invalid()
  // El original puede cambiar mientras se espera la reserva. Enviar solo la vista validada.
  const copy = new Uint8Array(bytes)
  const data = Buffer.from(copy.buffer)
  if (!(format === 'png' ? validPng(data) : validJpeg(data))) throw invalid()
  return { image: { format, source: { bytes: copy } } }
}
