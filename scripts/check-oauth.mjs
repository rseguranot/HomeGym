// Prueba la compilación privada y el inicio del flujo Google sin conectar a un proveedor.
import { build } from 'vite'
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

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
  let exchanged = false
  let loaded = false
  const now = Math.floor(Date.now() / 1000)
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  // El navegador solo procesa el retorno. La validación criptográfica se prueba en el servidor.
  const id = [encode({ alg: 'RS256' }), encode({
    sub: 'fixture', aud: testConfig.VITE_COGNITO_CLIENT_ID,
    iss: testConfig.VITE_COGNITO_ISSUER, iat: now, exp: now + 300,
  }), 'fixture'].join('.')
  const headers = {
    'access-control-allow-origin': base, 'access-control-allow-methods': 'POST',
    'access-control-allow-headers': 'authorization, content-type',
  }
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
    if (url.href === cognito + '/oauth2/token' || url.href === testConfig.VITE_ACCOUNT_API) {
      const req = route.request()
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      if (url.origin === cognito) {
        const body = new URLSearchParams(req.postData())
        const proof = createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url')
        exchanged = body.get('code') === 'prueba' && proof === request.searchParams.get('code_challenge')
        if (!exchanged) return route.fulfill({ status: 400, headers })
        return route.fulfill({ headers, json: {
          id_token: id, access_token: 'local', token_type: 'Bearer', expires_in: 300,
        } })
      }
      loaded = req.headers().authorization === 'Bearer ' + id && req.postDataJSON().type === 'view'
      return route.fulfill({ headers, json: {
        view: { status: 'invitedOnly', name: 'Ana', email: 'ana@example.test' },
      } })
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
  assert(!exchanged && !loaded)
  await page.clock.install()
  await page.goto(base + '/?code=prueba&state=' + encodeURIComponent(args.get('state')))
  await page.getByLabel('Edad en años cumplidos').waitFor({ timeout: 5000 })
  assert(exchanged && loaded)
  assert.equal(page.url(), base + '/')
  await page.clock.fastForward(301000)
  await login.waitFor({ timeout: 5000 })
  assert.equal(await page.getByLabel('Edad en años cumplidos').count(), 0)
  console.log('PKCE, estado, retorno, invitación y cierre por vencimiento verificados sin red externa.')
} finally {
  await browser.close()
}
