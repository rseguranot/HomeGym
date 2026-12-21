import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import vm from 'node:vm'
import { transformSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import { endpoint, offlineRetryLabel, renderFixtureIndex } from './manifest.mjs'

const apk = Buffer.from('solo los bytes de un escenario ficticio')
const html = renderFixtureIndex('<html><head></head><body></body></html>', apk, '0.14.0')
const script = html.match(/<script id="homegym-android-selector-fixture">([\s\S]+?)<\/script>/)?.[1]
assert(script)

test('el anuncio inyectado usa la sintaxis que entiende Chrome 69 sin transpilar', () => {
  const source = target => transformSync(script, { target, minifySyntax: false }).code
  assert.equal(source('chrome69'), source('esnext'))
})

test('intercepta solo la consulta del anuncio y respeta el aborto', async () => {
  const calls = []
  const originalResponse = new Response('delegada', { status: 202 })
  const window = { fetch(...args) { calls.push(args); return Promise.resolve(originalResponse) } }
  const document = { querySelectorAll: () => [] }
  vm.runInNewContext(script, { document, window, Request, Response })

  for (const input of [endpoint, new Request(endpoint)]) {
    const response = await window.fetch(input)
    assert.equal(response.headers.get('Content-Type'), 'application/json')
    assert.deepEqual(await response.json(), {
      version: '0.14.0', url: 'https://android-selector.example.test/',
      sha256: createHash('sha256').update(apk).digest('hex'),
    })
  }
  const abort = new AbortController()
  const reason = new Error('cancelado')
  abort.abort(reason)
  await assert.rejects(window.fetch(endpoint, { signal: abort.signal }), error => error === reason)
  assert.deepEqual(calls, [])

  const other = 'https://other.example.test/updates/version.json'
  const post = new Request(endpoint, { method: 'POST' })
  assert.equal(await window.fetch(other), originalResponse)
  assert.equal(await window.fetch(post), originalResponse)
  assert.deepEqual(calls.map(args => args[0]), [other, post])
})

test('simula la pérdida de red después del permiso requerido y señala el mismo botón de reintento', async () => {
  const dom = new JSDOM('<aside><button>Instalar actualización</button><p role="status">APK verificada.</p></aside>')
  const { document } = dom.window
  const callbacks = []
  const window = {
    fetch() { assert.fail('El anuncio del ensayo no necesita red') },
    setTimeout(callback) { callbacks.push(callback) },
  }
  try {
    vm.runInNewContext(script, { document, window, Request, Response })
    const button = document.querySelector('button')
    assert.equal((await window.fetch(endpoint)).status, 200)
    assert.equal(callbacks.length, 0)
    document.querySelector('[role="status"]').textContent =
      'Autoriza a HomeGym a instalar aplicaciones desde esta fuente en Ajustes de Android. Luego vuelve a intentarlo.'
    await assert.rejects(window.fetch(endpoint), { name: 'TypeError', message: 'Sin red en el anuncio de ensayo.' })
    assert.equal(callbacks.length, 1)
    callbacks.shift()()
    assert.equal(button.textContent, offlineRetryLabel)
    assert.equal(button.getAttribute('aria-label'), offlineRetryLabel)
    assert.equal(document.querySelector('button'), button)
    button.textContent = 'Instalar actualización'
    await assert.rejects(window.fetch(endpoint), { name: 'TypeError' })
    document.querySelector('aside').remove()
    callbacks.shift()()
    assert.equal(button.textContent, 'Instalar actualización')
  } finally {
    dom.window.close()
  }
})
