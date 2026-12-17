// Prueba la compilación privada y el inicio del flujo Google sin conectar a un proveedor.
import { build } from 'vite'
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import assert from 'node:assert/strict'

const base = 'https://app.example.test'
const cognito = 'https://homegym-fixture.auth.us-east-1.amazoncognito.com'
const testConfig = {
  VITE_ACCOUNT_API: 'https://api.example.test/account',
  VITE_COGNITO_ISSUER: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Test',
  VITE_COGNITO_CLIENT_ID: 'testpublicclient',
  VITE_COGNITO_DOMAIN: cognito,
}
const outDir = 'private/check-oauth'
await build({
  mode: 'oauth-test',
  envFile: false,
  logLevel: 'error',
  build: { outDir, emptyOutDir: true },
  define: Object.fromEntries(
    Object.entries(testConfig).map(([k, v]) => ['import.meta.env.' + k, JSON.stringify(v)]),
  ),
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  let request
  const types = {
    '.css': 'text/css',
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.png': 'image/png',
    '.webp': 'image/webp',
  }
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === cognito && url.pathname === '/oauth2/authorize') {
      request = url
      return route.fulfill({ body: 'Acceso de prueba', contentType: 'text/html' })
    }
    if (url.origin !== base) return route.abort()
    const filename = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    if (!/^[\w./-]+$/.test(filename) || filename.includes('..')) return route.abort()
    try {
      return await route.fulfill({
        body: await readFile(resolve(outDir, filename)),
        contentType: types[extname(filename)],
      })
    } catch {
      return route.fulfill({ status: 404 })
    }
  })
  const token = 'a'.repeat(43)
  await page.goto(base + '/#invite=' + token)
  const login = page.getByRole('button', { name: 'Continuar con Google' })
  await login.waitFor({ timeout: 5000 })
  assert.equal(page.url(), base + '/')
  assert.equal(await page.getByText('Entrar como Ana').count(), 0)
  await login.click()
  await page.waitForURL(cognito + '/oauth2/authorize**', { timeout: 5000 })
  const args = request.searchParams
  for (const [k, v] of Object.entries({
    client_id: testConfig.VITE_COGNITO_CLIENT_ID,
    response_type: 'code',
    redirect_uri: base + '/',
    identity_provider: 'Google',
    code_challenge_method: 'S256',
  }))
    assert.equal(args.get(k), v)
  assert(args.get('state')?.length >= 16)
  assert.equal(args.get('code_challenge').length, 43)
  assert(!request.href.includes(token))
  assert(!args.has('code_verifier'))
  assert(!args.has('client_secret'))
  await page.goto(base + '/?code=ejemplo&state=desconocido')
  await page.getByRole('alert').waitFor({ timeout: 5000 })
  assert.equal(page.url(), base + '/')
  console.log('Inicio PKCE verificado y retorno con estado desconocido rechazado. Red externa bloqueada.')
} finally {
  await browser.close()
}
