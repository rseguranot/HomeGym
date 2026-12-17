import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { preview } from 'vite'

// Prueba los recursos de dist generados por android:sync con API ausentes en Chrome 69.
const server = await preview({ mode: 'android', preview: { host: '127.0.0.1', port: 0 } })
try {
  const address = server.httpServer.address()
  assert(address && typeof address !== 'string')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      delete Intl.ListFormat
      delete Array.prototype.at
      delete Array.prototype.flat
      delete Array.prototype.flatMap
      delete Object.hasOwn
      delete Promise.allSettled
      delete Crypto.prototype.randomUUID
      delete globalThis.queueMicrotask
      delete globalThis.structuredClone
      delete globalThis.globalThis
    })
    await page.goto(`http://127.0.0.1:${address.port}`)
    await page.getByRole('button', { name: 'Entrar como Ana', exact: true }).click()
    await page.getByRole('spinbutton', { name: 'Edad ficticia en años' }).fill('28')
    await page.getByRole('button', { name: 'Continuar', exact: true }).click()
    await page.getByRole('radio', { name: 'Femenino', exact: true }).check()
    const values = await page.evaluate(async () => {
      const original = { values: [['a'], ['b']] }
      const copy = structuredClone(original)
      copy.values[0].push('c')
      return {
        original: original.values.flat(),
        last: copy.values.flatMap(list => list).at(-2),
        owns: Object.hasOwn(copy, 'values'),
        status: (await Promise.allSettled([Promise.resolve()]))[0].status,
        deferred: await new Promise(resolve => queueMicrotask(() => resolve(true))),
        uuid: crypto.randomUUID(),
      }
    })
    const { uuid, ...apis } = values
    assert.deepEqual(apis, { original: ['a', 'b'], last: 'c', owns: true, status: 'fulfilled', deferred: true })
    assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.deepEqual(errors, [])
    console.log('Arranque y cuestionario verificados con API antiguas simuladas.')
  } finally {
    await browser.close()
  }
} finally {
  await new Promise(resolve => server.httpServer.close(resolve))
}
