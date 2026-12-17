import assert from 'node:assert/strict'
import { lstat, open, readFile, readdir, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compileFunction } from 'node:vm'

const root = fileURLToPath(new URL('../', import.meta.url))
const maxAssetBytes = 250 * 1024 * 1024
const maxPhotoBytes = 2 * 1024 * 1024

export function requirePhotoApiRuntime() {
  if (process.platform !== 'linux' || process.arch !== 'x64' || !process.version.startsWith('v24.')) {
    throw new Error('El paquete de fotos requiere Node.js 24 en Linux x64 con glibc.')
  }
  const libc = process.report.getReport().header.glibcVersionRuntime
  const [major, minor] = (libc ?? '').split('.').map(Number)
  if (!(major > 2 || (major === 2 && minor >= 28)) || !(Number(process.versions.napi) >= 9)) {
    throw new Error('Sharp requiere glibc 2.28 o posterior y Node-API 9 o posterior.')
  }
}

async function assetSize(path) {
  let bytes = 0
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const file = join(path, entry.name)
    if (entry.isDirectory()) bytes += await assetSize(file)
    else if (entry.isFile()) bytes += (await lstat(file)).size
    else throw new Error('El paquete de fotos contiene un enlace o archivo especial.')
  }
  return bytes
}

async function checkElf(path) {
  const handle = await open(path, 'r')
  try {
    const header = Buffer.alloc(20)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    assert.equal(bytesRead, header.length)
    assert.equal(header.subarray(0, 4).toString('hex'), '7f454c46', 'Se esperaba un binario ELF de Linux.')
    assert.equal(header[4], 2, 'Se esperaba ELF de 64 bits.')
    assert.equal(header[5], 1, 'Se esperaba el orden de bytes de Linux x64.')
    assert.equal(header.readUInt16LE(18), 62, 'Se esperaba la arquitectura x86-64.')
  } finally {
    await handle.close()
  }
}

async function checkHandler(requireAsset) {
  const path = '/account/progress-photos'
  const origin = 'https://piloto.example.test'
  const route = 'POST ' + path
  const event = {
    version: '2.0', routeKey: route, rawPath: path, rawQueryString: '',
    requestContext: { routeKey: route, http: { method: 'POST', path } },
    headers: { origin, 'content-type': 'application/json' },
    body: '{"type":"list"}', isBase64Encoded: false,
  }
  if (process.env.PROGRESS_PHOTOS_API === 'enabled')
    throw new Error('Ejecuta la prueba del artefacto con la API de fotos apagada en el entorno.')
  const { createPhotoLambda, handler } = requireAsset('./index.js')
  assert.equal(typeof handler, 'function')
  const disabled = await handler(event)
  assert.equal(disabled.statusCode, 503)
  assert.match(disabled.headers['cache-control'], /no-store/)
  // La configuración ficticia carga el normalizador y rechaza la falta de token antes de llamar a AWS.
  const fixture = createPhotoLambda({
    PROGRESS_PHOTOS_API: 'enabled', AWS_REGION: 'us-east-1', APP_ORIGIN: origin,
    USER_POOL_ID: 'us-east-1_Ficticio', CLIENT_ID: 'clienteficticio',
    OWNER_SUB: '00000000-0000-4000-8000-000000000001', TABLE_NAME: 'fotos-ficticias',
    PROGRESS_PHOTOS_BUCKET: 'fotos-ficticias',
    PROGRESS_PHOTOS_ROLE_ARN: 'arn:aws:iam::000000000000:role/FotosFicticias',
  })
  assert.equal((await fixture(event)).statusCode, 401, 'La configuración de prueba debe cargar el paquete de fotos.')
}

async function checkNormalization(dir, requireAsset, source) {
  // Resolver Sharp desde el artefacto. El código auxiliar de prueba no forma parte del ZIP.
  const filename = join(dir, 'smoke-normalize.cjs')
  const fixture = { exports: {} }
  const load = compileFunction(source, ['exports', 'require', 'module', '__filename', '__dirname'], { filename })
  load(fixture.exports, requireAsset, fixture, filename, dir)
  const { normalizeProgressPhoto } = fixture.exports
  const sharp = requireAsset('sharp')

  const jpeg = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#284678' } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer()
  const normalized = await normalizeProgressPhoto({ format: 'jpeg', bytes: jpeg })
  const metadata = await sharp(normalized.bytes).metadata()
  assert.equal(normalized.format, 'jpeg')
  assert.deepEqual([metadata.width, metadata.height], [40, 60])
  assert.equal(metadata.exif, undefined)
  assert.equal(metadata.orientation, undefined)

  const png = await sharp({ create: { width: 2560, height: 640, channels: 4, background: '#28467880' } })
    .png().toBuffer()
  const resized = await normalizeProgressPhoto({ format: 'png', bytes: png })
  const pngMeta = await sharp(resized.bytes).metadata()
  assert.equal(resized.format, 'png')
  assert.deepEqual([pngMeta.width, pngMeta.height, pngMeta.hasAlpha], [2048, 512, true])
  assert.ok(resized.bytes.byteLength <= maxPhotoBytes)
  assert.deepEqual(await normalizeProgressPhoto({ format: 'png', bytes: png }), resized)
}

export async function checkPhotoApiPackage(directory, normalizerSource) {
  requirePhotoApiRuntime()
  const dir = await realpath(directory)
  assert.deepEqual((await readdir(dir)).sort(), ['index.js', 'node_modules', 'package.json'])
  assert.deepEqual((await readdir(join(dir, 'node_modules'))).sort(), ['@img', 'detect-libc', 'semver', 'sharp'])
  assert.deepEqual((await readdir(join(dir, 'node_modules/@img'))).sort(),
    ['colour', 'sharp-libvips-linux-x64', 'sharp-linux-x64'])
  const bytes = await assetSize(dir)
  assert.ok(bytes <= maxAssetBytes, 'El paquete supera el límite descomprimido de Lambda.')
  const requireAsset = createRequire(join(dir, 'index.js'))
  const resolveLocal = async (name, requireFrom = requireAsset) => {
    const absolute = await realpath(requireFrom.resolve(name))
    const inside = relative(dir, absolute)
    assert.ok(inside.startsWith('node_modules' + sep), 'La dependencia debe resolverse dentro del artefacto.')
    return absolute
  }
  const requireSharp = createRequire(await resolveLocal('sharp'))
  for (const dependency of ['@img/colour', 'detect-libc', 'semver']) await resolveLocal(dependency, requireSharp)
  const nativePackage = await resolveLocal('@img/sharp-linux-x64/package', requireSharp)
  // La exportación sharp.node es un cargador CommonJS. El ELF está en lib/.
  const loader = await resolveLocal('@img/sharp-linux-x64/sharp.node', requireSharp)
  assert.equal(dirname(loader), dirname(nativePackage))
  const bindingDir = join(dirname(nativePackage), 'lib')
  const bindings = (await readdir(bindingDir)).filter(name => name.endsWith('.node'))
  assert.equal(bindings.length, 1, 'Se esperaba un único binario nativo de Sharp para Linux x64.')
  const addon = await realpath(join(bindingDir, bindings[0]))
  await checkElf(addon)
  const vipsDir = join(dir, 'node_modules/@img/sharp-libvips-linux-x64/lib')
  const libraries = (await readdir(vipsDir)).filter(name => /\.so(?:\.\d+)*$/.test(name))
  assert.ok(libraries.length, 'Faltan las bibliotecas nativas de libvips.')
  for (const file of libraries) await checkElf(join(vipsDir, file))
  await checkHandler(requireAsset)
  await checkNormalization(dir, requireAsset, normalizerSource)
  assert.ok(requireAsset.cache[addon]?.loaded, 'Sharp debe cargar el binario comprobado del paquete.')
  console.log('Paquete de fotos verificado en Linux x64, Node.js 24.', { bytes })
  return bytes
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length > 4) throw new Error('Indica el directorio del paquete y el archivo CJS de prueba.')
  requirePhotoApiRuntime()
  const source = await readFile(process.argv[3] ?? join(root, 'private/photo-api-smoke.cjs'), 'utf8')
  await checkPhotoApiPackage(process.argv[2] ?? join(root, 'private/photo-api'), source)
}
