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
