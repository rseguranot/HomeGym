import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const scope = '/instalar/'
const manifestPath = scope + 'manifest.webmanifest'
const immutablePage = /^\/instalar\/app-([a-f0-9]{64})\.html$/
const staticFile = /^\/(?:hg\.svg|assets\/[\w.-]+\.(?:js|css|woff2?)|media\/[\w.-]+\.(?:webp|png))$/

export async function verifyInstallable(domain) {
  assert.match(domain, /^[a-z0-9]+\.cloudfront\.net$/)
  const origin = 'https://' + domain
  const fetchPath = path => fetch(origin + path, {
    redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(20_000),
  })
  async function get(path, type, cache) {
    const response = await fetchPath(path)
    assert.equal(response.status, 200, path)
    if (type) assert.match(response.headers.get('content-type') ?? '', type, path)
    if (cache) assert.match(response.headers.get('cache-control') ?? '', cache, path)
    return Buffer.from(await response.arrayBuffer())
  }

  const [html, manifestBytes, worker] = await Promise.all([
    get(scope, /^text\/html\b/, /\bno-store\b/),
    get(manifestPath, /^application\/manifest\+json\b/, /\bno-cache\b/),
    get(scope + 'sw.js', /^(?:text|application)\/javascript\b/, /\bno-cache\b/),
  ])
  const htmlText = html.toString('utf8')
  const manifest = JSON.parse(manifestBytes)
  assert.equal(manifest.id, scope)
  assert.equal(manifest.start_url, scope)
  assert.equal(manifest.scope, scope)
  assert.equal(manifest.display, 'standalone')
  assert.ok(htmlText.includes(`rel="manifest" href="${manifestPath}"`))
  const declared = /^const CACHE="homegym-instalar-([a-f0-9]{18})", FILES=(\[[^\r\n]*\])\r?\n/.exec(worker.toString('utf8'))
  assert.ok(declared, 'El worker publicado no declara un inventario válido.')
  const files = JSON.parse(declared[2])
  assert.ok(files.length > 0 && files.every(file => typeof file === 'string'))
  assert.deepEqual(files, [...new Set(files)].sort())
  const digestList = /^ +const integrity=(\[[^\r\n]*\])\r?\n/m.exec(worker.toString('utf8'))
  assert.ok(digestList, 'El worker publicado no declara las huellas individuales.')
  const digests = JSON.parse(digestList[1])
  assert.ok(Array.isArray(digests) && digests.length === files.length && digests.every(digest =>
    typeof digest === 'string' && /^sha256-[a-zA-Z0-9+/]{43}=$/.test(digest)), 'El inventario de huellas no es válido.')
  const entries = files.filter(file => immutablePage.test(file))
  assert.equal(entries.length, 1)
  const [entry] = entries
  assert.ok(files.every(file => file === entry || file === manifestPath || staticFile.test(file)))
  assert.ok(files.includes(manifestPath))
  for (const size of [192, 512]) {
    const icon = `/media/icon-${size}.png`
    assert.ok(manifest.icons.some(item => item.src === icon && item.sizes === `${size}x${size}`))
    assert.ok(files.includes(icon), `Falta el icono ${size} en la caché.`)
  }
  const script = /<script\b[^>]*\bsrc="(\/assets\/[\w.-]+\.js)"/.exec(htmlText)?.[1]
  assert.ok(script && files.includes(script), 'La entrada HTML usa un módulo fuera de la caché.')

  const snapshot = await get(entry, /^text\/html\b/, /\bimmutable\b/)
  assert.equal(createHash('sha256').update(snapshot).digest('hex'), immutablePage.exec(entry)[1])
  assert.deepEqual(snapshot, html, 'El HTML público y el worker corresponden a publicaciones distintas.')
  const integrity = createHash('sha256')
  for (let i = 0; i < files.length; i += 8) {
    const batch = files.slice(i, i + 8)
    const bodies = await Promise.all(batch.map(path => path === entry ? snapshot
      : path === manifestPath ? manifestBytes : get(path)))
    batch.forEach((path, index) => {
      const bytes = bodies[index]
      const digest = 'sha256-' + createHash('sha256').update(bytes).digest('base64')
      assert.equal(digest, digests[i + index], 'La huella publicada difiere de los bytes de ' + path)
      integrity.update(path).update(bytes)
    })
  }
  assert.equal(integrity.digest('hex').slice(0, 18), declared[1], 'La caché publicada difiere de su inventario.')

  const redirect = await fetchPath('/instalar')
  assert.equal(redirect.status, 308)
  assert.equal(redirect.headers.get('location'), scope)
  await redirect.body?.cancel()
  for (const path of ['/sw.js', '/private/simulador.txt', '/account', '/account/progress-photos',
    '/account/android-download', '/updates/android.json', '/coach']) {
    const response = await fetchPath(path)
    assert.equal(response.status, 404, path)
    await response.body?.cancel()
  }
  console.log(`Demo instalable pública verificada. ${files.length} huellas coinciden con los archivos de ${origin}${scope}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await verifyInstallable(process.argv[2])
}
