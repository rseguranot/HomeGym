import sharp from 'sharp'
import { mkdir, access, rm } from 'node:fs/promises'
await mkdir('public/media', { recursive: true })
for (const size of [192, 512]) {
  await sharp('public/hg.svg', { density: 512 })
    .resize(size, size)
    .png()
    .toFile('public/media/icon-' + size + '.png')
}
await rm('public/media/bowl.webp', { force: true })
for (const name of ['sofia-hg', 'leo-hg', 'plancha-sofia', 'plancha-leo', 'desayunos', 'progreso-ejemplo']) {
  const original = 'design/pantallas/' + name + '-v1.png'
  if (
    !(await access(original).then(
      () => true,
      () => false,
    ))
  ) {
    await rm('public/media/' + name + '.webp', { force: true })
    console.warn('Vista sin fotografía. Recupera desde S3: ' + original)
    continue
  }
  await sharp(original)
    .resize({ width: name === 'desayunos' ? 960 : 750 })
    .webp({ quality: 85 })
    .toFile('public/media/' + name + '.webp')
}
// La lámina de referencia A tiene un ejercicio por fila y un coach por columna.
const sheet = 'design/pantallas/series-v1.png'
const source = await access(sheet).then(
  () => sharp(sheet),
  () => null,
)
const { width, height } = source ? await source.metadata() : {}
for (const [i, movement] of ['sentadilla', 'hombros'].entries()) {
  for (const [j, coach] of ['sofia', 'leo'].entries()) {
    const target = 'public/media/' + movement + '-' + coach + '.webp'
    if (!source) {
      await rm(target, { force: true })
      continue
    }
    const w = Math.floor(width / 2)
    const h = Math.floor(height / 2)
    await source
      .clone()
      .extract({ left: j * w, top: i * h, width: w, height: h })
      .webp({ quality: 88 })
      .toFile(target)
  }
}

// Encuadre B de la media sentadilla. Las coordenadas omiten rótulos y divisores de la lámina.
const squatSheet = 'design/ejercicios/media-sentadilla/secuencia-b-v1.png'
const squat = await access(squatSheet).then(() => sharp(squatSheet), () => null)
if (squat) {
  const { width, height } = await squat.metadata()
  if (width !== 1536 || height !== 1024) throw new Error('La lámina B de media sentadilla tiene otras dimensiones.')
}
for (const { coach, top, height } of [
  { coach: 'leo', top: 153, height: 411 },
  { coach: 'sofia', top: 572, height: 442 },
]) {
  for (const [phase, left] of [124, 594, 1062].entries()) {
    const output = `public/media/sentadilla-secuencia-${coach}-${phase}.webp`
    if (!squat) {
      await rm(output, { force: true })
      continue
    }
    await squat.clone().extract({ left, top, width: 466, height })
      .resize(450, 420, { fit: 'contain', background: '#d0d0d0' })
      .webp({ quality: 86 }).toFile(output)
  }
}
// Los índices son permanentes para conservar también los planes anteriores.
for (const [name, rows, offset, count, columns = 4] of [
  ['desayunos', 4, 0, 11],
  ['platos', 6, 11, 24],
  ['rd-platos', 4, 35, 16],
  ['rd-meriendas', 3, 51, 9, 3],
  ['rd-avena', 1, 60, 1, 1],
  ['rd-pina', 1, 61, 1, 1],
  ['rd-sandia', 1, 62, 1, 1],
]) {
  const file = 'design/pantallas/' + name + '-v1.png'
  const image = await access(file).then(
    () => sharp(file),
    () => null,
  )
  const { width, height } = image ? await image.metadata() : {}
  for (let i = 0; i < count; i++) {
    const path = 'public/media/plato-' + (offset + i) + '.webp'
    if (!image) {
      await rm(path, { force: true })
      continue
    }
    const w = Math.floor(width / columns)
    const h = Math.floor(height / rows)
    await image
      .clone()
      .extract({
        left: (i % columns) * w + 3,
        top: Math.floor(i / columns) * h + 3,
        width: w - 6,
        height: h - 6,
      })
      .resize(252, 252)
      .webp({ quality: 88 })
      .toFile(path)
  }
}

// Tarjetas del cuestionario B. El mismo orden se usa en FoodImage y Personalization.
for (const [sheet, rows, count] of [
  ['zonas', 4, 16], ['objetos', 3, 10], ['frutas', 3, 12], ['viveres', 4, 16], ['otros', 5, 17],
]) {
  const path = 'design/pantallas/preguntas-' + sheet + '-v1.png'
  const image = await access(path).then(() => sharp(path), () => null)
  const meta = await image?.metadata()
  for (let index = 0; index < count; index++) {
    const target = 'public/media/q-' + sheet + '-' + index + '.webp'
    if (!meta) {
      await rm(target, { force: true })
      continue
    }
    const width = Math.floor(meta.width / 4)
    const height = Math.floor(meta.height / rows)
    await image.clone().extract({
      left: index % 4 * width + 4, top: Math.floor(index / 4) * height + 5,
      width: width - 8, height: height - 10,
    }).resize(252, 222, { fit: 'contain', background: '#101114' }).webp({ quality: 86 }).toFile(target)
  }
}
