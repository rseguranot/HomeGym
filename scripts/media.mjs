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
for (const name of ['sofia-hg', 'leo-hg', 'plancha-sofia', 'plancha-leo', 'desayunos']) {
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
// Las dos láminas se empaquetan en fotos individuales. También se precargan sin conexión.
for (const [name, rows, offset, count] of [
  ['desayunos', 4, 0, 11],
  ['platos', 6, 11, 22],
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
    const w = Math.floor(width / 4)
    const h = Math.floor(height / rows)
    await image
      .clone()
      .extract({
        left: (i % 4) * w + 3,
        top: Math.floor(i / 4) * h + 3,
        width: w - 6,
        height: h - 6,
      })
      .resize(252, 252)
      .webp({ quality: 88 })
      .toFile(path)
  }
}
