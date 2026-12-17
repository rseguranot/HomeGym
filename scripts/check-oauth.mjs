// Prueba el piloto con un proveedor OAuth simulado y la API de cuentas en memoria.
import { build } from 'vite'
import { chromium, webkit } from 'playwright'
import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createOAuthFixture } from './oauth-fixture.ts'

const base = 'https://app.example.test'
const cognito = 'https://homegym-fixture.auth.us-east-1.amazoncognito.com'
const pool = 'us-east-1_Test'
const testConfig = {
  VITE_ACCOUNT_API: 'https://api.example.test/account',
  VITE_COGNITO_ISSUER: 'https://cognito-idp.us-east-1.amazonaws.com/' + pool,
  VITE_COGNITO_CLIENT_ID: 'testpublicclient',
  VITE_COGNITO_DOMAIN: cognito,
}
const outDir = 'private/check-oauth'
Object.assign(process.env, testConfig)
await build({
  mode: 'pilot',
  logLevel: 'error',
  build: { outDir, emptyOutDir: true },
})

const cors = {
  'access-control-allow-origin': base,
  'access-control-allow-methods': 'POST',
  'access-control-allow-headers': 'authorization, content-type',
}
const mediaTypes = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

async function authenticate(browser, fixture, account, { invite = false, invalidState = false } = {}) {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const requests = []
  const unexpected = []
  let authorization
  let exchanges = 0
  const identityToken = fixture.issueIdToken(account)
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === cognito && url.pathname === '/oauth2/authorize' && request.method() === 'GET') {
      authorization = url
      return route.fulfill({ body: 'Acceso de prueba', contentType: 'text/html' })
    }
    if (url.href === cognito + '/oauth2/token' || url.href === testConfig.VITE_ACCOUNT_API) {
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
      if (url.origin === cognito) {
        const body = new URLSearchParams(request.postData())
        const proof = createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url')
        const authorized = request.method() === 'POST' && body.get('code') === 'prueba' &&
          body.get('redirect_uri') === base + '/' && proof === authorization?.searchParams.get('code_challenge')
        if (!authorized) return route.fulfill({ status: 400, headers: cors })
        exchanges++
        return route.fulfill({ headers: cors, json: {
          id_token: identityToken, access_token: 'prueba', token_type: 'Bearer',
          expires_in: fixture.tokenExpiresInSeconds,
        } })
      }
      const headers = await request.allHeaders()
      const body = request.postData() ?? ''
      const result = await fixture.api({ method: request.method(), headers, body })
      const command = JSON.parse(body)
      requests.push({
        type: command.type,
        status: result.statusCode,
        result: JSON.parse(result.body),
        receivedToken: headers.authorization === 'Bearer ' + identityToken,
        withCookie: Object.hasOwn(headers, 'cookie'),
        containsInvite: body.includes(fixture.invitationToken),
      })
      return route.fulfill({ status: result.statusCode, headers: { ...result.headers, ...cors }, body: result.body })
    }
    if (url.origin !== base) {
      unexpected.push(url.origin)
      return route.abort()
    }
    const filename = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    if (!/^[\w./-]+$/.test(filename) || filename.includes('..')) return route.abort()
    try {
      return await route.fulfill({
        body: await readFile(resolve(outDir, filename)),
        contentType: mediaTypes[extname(filename)],
      })
    } catch {
      return route.fulfill({ status: 404 })
    }
  })

  const login = page.getByRole('button', { name: 'Continuar con Google' })
  await page.goto(base + '/' + (invite ? '#invite=' + fixture.invitationToken : ''))
  await expect(login).toBeVisible()
  assert.equal(page.url(), base + '/')
  assert.equal(await page.getByText('Entrar como Ana').count(), 0)
  await login.click()
  await page.waitForURL(cognito + '/oauth2/authorize**')
  assert(authorization)
  const args = authorization.searchParams
  for (const [key, value] of Object.entries({
    client_id: testConfig.VITE_COGNITO_CLIENT_ID,
    response_type: 'code',
    redirect_uri: base + '/',
    identity_provider: 'Google',
    code_challenge_method: 'S256',
  })) assert.equal(args.get(key), value)
  assert(args.get('state')?.length >= 16)
  assert.equal(args.get('code_challenge')?.length, 43)
  assert(!authorization.href.includes(fixture.invitationToken))
  assert(!args.has('code_verifier'))
  assert(!args.has('client_secret'))
  if (invalidState) {
    await page.goto(base + '/?code=ejemplo&state=desconocido')
    await expect(page.getByRole('alert')).toBeVisible()
    assert.equal(page.url(), base + '/')
    assert.equal(exchanges, 0)
    assert.equal(requests.length, 0)
  }
  await page.clock.install()
  await page.goto(base + '/?code=prueba&state=' + encodeURIComponent(args.get('state')))
  await expect.poll(() => requests.find(record => record.type === 'view')?.status).toBe(200)
  assert.equal(exchanges, 1)
  return { page, login, requests, unexpected }
}

function verifyMembership(view, fixture, profileId) {
  assert.equal(view.status, 'active')
  assert.equal(view.role, 'member')
  assert.equal(view.family.id, fixture.familyId)
  const id = view.snapshot.profile.id
  if (profileId !== undefined) assert.equal(id, profileId)
  const own = view.family.members.filter(member => member.id === id)
  assert.equal(own.length, 1)
  assert.equal(own[0].householdId, fixture.householdId)
  assert.equal(own[0].role, 'member')
  return id
}

async function acceptInvitation(page) {
  const age = page.getByLabel('Edad en años cumplidos')
  await expect(age).toBeVisible()
  await age.fill('25')
  await page.getByRole('button', { name: 'Aceptar invitación' }).click()
}

function verifyTransport(session) {
  assert.equal(session.unexpected.length, 0)
  assert(session.requests.length > 0)
  for (const record of session.requests) {
    assert(record.receivedToken)
    assert(!record.withCookie)
    assert.equal(record.containsInvite, record.type === 'acceptInvite')
  }
}

async function run(name, engine) {
  const fixture = await createOAuthFixture({
    origin: base, userPoolId: pool, clientId: testConfig.VITE_COGNITO_CLIENT_ID,
  })
  const browser = await engine.launch()
  try {
    const wrong = await authenticate(browser, fixture, 'outsider', { invite: true })
    await acceptInvitation(wrong.page)
    await expect.poll(() => wrong.requests.find(record => record.type === 'acceptInvite')?.status).toBe(403)
    await expect(wrong.page.getByRole('heading', { name: 'Invitación a HomeGym' })).toBeVisible()
    assert.equal(wrong.requests[0].result.view.status, 'invitedOnly')
    assert.equal(wrong.requests[0].result.view.family, undefined)
    assert.equal(wrong.requests[0].result.view.snapshot, undefined)
    verifyTransport(wrong)
    await wrong.page.close()

    const correct = await authenticate(browser, fixture, 'invitee', { invite: true, invalidState: true })
    assert.equal(correct.requests[0].result.view.status, 'invitedOnly')
    await acceptInvitation(correct.page)
    const form = correct.page.getByRole('form', { name: 'Cuestionario inicial' })
    await expect(form).toBeVisible()
    const accepted = correct.requests.find(record => record.type === 'acceptInvite')
    assert.equal(accepted?.status, 200)
    const profileId = verifyMembership(accepted.result.view, fixture)
    await expect(correct.page).toHaveURL(base + '/')
    assert.equal(accepted.result.view.snapshot.answers.age, 25)
    await form.getByRole('radio', { name: 'Femenino', exact: true }).check()
    await form.getByRole('button', { name: 'Continuar' }).click()
    await expect.poll(() => correct.requests.find(record => record.type === 'planner')?.status).toBe(200)
    const saved = correct.requests.find(record => record.type === 'planner').result.view.snapshot
    assert(saved.step > accepted.result.view.snapshot.step)
    assert.equal(saved.answers.age, 25)
    assert.equal(saved.answers.gender, 'Femenino')
    const beforeReload = correct.requests.length
    await correct.page.reload()
    await expect(form).toBeVisible()
    const restored = correct.requests.slice(beforeReload).find(record => record.type === 'view')
    verifyMembership(restored.result.view, fixture, profileId)
    assert.deepEqual(restored.result.view.snapshot, saved)
    await expect(correct.page.getByRole('button', { name: 'Aceptar invitación' })).toHaveCount(0)

    const replay = await fixture.api({
      method: 'POST',
      headers: {
        origin: base,
        'content-type': 'application/json',
        authorization: 'Bearer ' + fixture.issueIdToken('invitee'),
      },
      body: JSON.stringify({ type: 'acceptInvite', age: 25, token: fixture.invitationToken }),
    })
    assert.equal(replay.statusCode, 403)

    const fresh = await authenticate(browser, fixture, 'invitee')
    await expect(fresh.page.getByRole('form', { name: 'Cuestionario inicial' })).toBeVisible()
    verifyMembership(fresh.requests[0].result.view, fixture, profileId)
    assert.deepEqual(fresh.requests[0].result.view.snapshot, saved)
    verifyTransport(fresh)
    await fresh.page.close()

    await correct.page.clock.fastForward((fixture.tokenExpiresInSeconds + 1) * 1000)
    await expect(correct.login).toBeVisible()
    await expect(form).toHaveCount(0)
    verifyTransport(correct)
    console.log(name + ' · PKCE, correo de invitación, membresía, borrador y vencimiento verificados sin red externa.')
  } finally {
    await browser.close()
  }
}

await run('Chromium', chromium)
await run('WebKit', webkit)
