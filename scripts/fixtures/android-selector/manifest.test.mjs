import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import vm from 'node:vm'
import { transformSync } from 'esbuild'
import { endpoint, renderFixtureIndex } from './manifest.mjs'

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
  vm.runInNewContext(script, { window, Request, Response })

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
