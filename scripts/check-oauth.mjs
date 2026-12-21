// Prueba el piloto con un proveedor OAuth simulado y la API de cuentas en memoria.
import { build } from 'vite'
import { chromium, webkit } from 'playwright'
import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import sharp from 'sharp'
import { createOAuthFixture } from './oauth-fixture.ts'

const base = 'https://app.example.test'
const cognito = 'https://homegym-fixture.auth.us-east-1.amazoncognito.com'
const pool = 'us-east-1_Test'
const testConfig = {
  VITE_ACCOUNT_API: 'https://api.example.test/account',
  VITE_COGNITO_ISSUER: 'https://cognito-idp.us-east-1.amazonaws.com/' + pool,
  VITE_COGNITO_CLIENT_ID: 'testpublicclient',
  VITE_COGNITO_DOMAIN: cognito,
  VITE_PROGRESS_PHOTOS: 'enabled',
}
const downloadEndpoint = testConfig.VITE_ACCOUNT_API + '/android-download'
const photoEndpoint = testConfig.VITE_ACCOUNT_API + '/progress-photos'
// PNG sintético de un píxel, sin datos de cámara.
const testPhoto = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC'
const peerPhoto = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNQnu4KAAHgAQBmI39OAAAAAElFTkSuQmCC'
const cameraPhoto = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#284678' } })
  .withMetadata({ orientation: 6 }).jpeg().toBuffer()
const outDir = 'private/check-oauth'
const templateFile = process.argv[2]
let pilotGate
if (templateFile) {
  const template = JSON.parse(await readFile(templateFile, 'utf8'))
  const functions = Object.values(template.Resources).filter(item => item.Type === 'AWS::CloudFront::Function')
  assert.equal(functions.length, 1, 'La plantilla debe contener una única función de rutas del piloto.')
  assert.equal(typeof functions[0].Properties.FunctionCode, 'string')
  pilotGate = runInNewContext(functions[0].Properties.FunctionCode + '\nhandler')
  console.log('El ensayo OAuth aplicará las rutas de la plantilla del frontend del piloto.')
}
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
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

async function authenticate(browser, fixture, account, { invite = false, invalidState = false } = {}) {
  const invitation = typeof invite === 'string' ? invite : fixture.invitationToken
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const requests = []
  const unexpected = []
  const downloads = []
  const signOuts = []
  let issuedDownload
  let authorization
  let exchanges = 0
  const identityToken = fixture.issueIdToken(account)
  await page.context().route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    // WebKit puede interceptar vistas Blob. Solo continuar con objetos locales de la app.
    if (url.protocol === 'blob:' && url.origin === base && request.method() === 'GET') {
      return route.continue()
    }
    if (url.origin === cognito && url.pathname === '/oauth2/authorize' && request.method() === 'GET') {
      authorization = url
      return route.fulfill({ body: 'Acceso de prueba', contentType: 'text/html' })
    }
    if (url.origin === cognito && url.pathname === '/logout' && request.method() === 'GET') {
      assert.deepEqual([...url.searchParams], [
        ['client_id', testConfig.VITE_COGNITO_CLIENT_ID], ['logout_uri', base + '/'],
      ])
      const headers = await request.allHeaders()
      assert.equal(headers.authorization, undefined)
      assert.equal(headers.cookie, undefined)
      signOuts.push(url.pathname)
      return route.fulfill({ body: 'Cierre de sesión de prueba', contentType: 'text/html' })
    }
    if (url.origin === fixture.androidArtifact.origin && url.pathname === fixture.androidArtifact.path) {
      if (request.method() !== 'GET' || url.href !== issuedDownload) {
        unexpected.push(url.origin)
        return route.abort()
      }
      downloads.push(await request.allHeaders())
      return route.fulfill({
        headers: {
          'access-control-allow-origin': base,
          'content-type': url.searchParams.get('response-content-type'),
          'content-disposition': url.searchParams.get('response-content-disposition'),
          'cache-control': url.searchParams.get('response-cache-control'),
        },
        body: fixture.androidArtifact.bytes,
      })
    }
    if (url.href === cognito + '/oauth2/token' || url.href === testConfig.VITE_ACCOUNT_API ||
        url.href === downloadEndpoint || url.href === photoEndpoint) {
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
      const isDownload = url.href === downloadEndpoint
      const isPhoto = url.href === photoEndpoint
      const dispatch = isPhoto ? fixture.photoApi : isDownload ? fixture.downloadApi : fixture.api
      const result = await dispatch({ method: request.method(), headers, body })
      const command = JSON.parse(body)
      const response = JSON.parse(result.body)
      if (isDownload && result.statusCode === 200) issuedDownload = response.url
      requests.push({
        type: isDownload ? 'android-download' : command.type,
        status: result.statusCode,
        result: response,
        ...(isDownload && { command, method: request.method() }),
        receivedToken: headers.authorization === 'Bearer ' + identityToken,
        withCookie: Object.hasOwn(headers, 'cookie'),
        containsInvite: body.includes(invitation),
      })
      return route.fulfill({ status: result.statusCode, headers: { ...result.headers, ...cors }, body: result.body })
    }
    if (url.origin !== base) {
      unexpected.push(url.origin)
      return route.abort()
    }
    let path = url.pathname === '/' ? '/index.html' : url.pathname
    if (pilotGate) {
      const routed = pilotGate({ request: {
        method: request.method(), uri: url.pathname,
        headers: Object.fromEntries(Object.entries(await request.allHeaders()).map(([key, value]) => [key, { value }])),
        querystring: Object.fromEntries([...url.searchParams].map(([key, value]) => [key, { value }])),
        cookies: {},
      } })
      if (routed.statusCode) return route.fulfill({ status: routed.statusCode })
      assert.equal(Object.keys(routed.querystring).length, 0)
      assert.equal(routed.headers.authorization, undefined)
      assert.equal(routed.headers.referer, undefined)
      path = routed.uri
    }
    const filename = path.slice(1)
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
  await page.goto(base + '/' + (invite ? '#invite=' + invitation : ''))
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
  assert(!authorization.href.includes(invitation))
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
  return { page, login, requests, unexpected, downloads, signOuts, identityToken }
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

async function photoRequest(session, command, expectedStatus = 200) {
  const response = await session.page.evaluate(async ({ endpoint, token, command }) => {
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(command),
    })
    return { status: response.status, body: await response.json() }
  }, { endpoint: photoEndpoint, token: session.identityToken, command })
  assert.equal(response.status, expectedStatus, 'Fotos de Progreso · ' + command.type)
  return response.body
}

async function expectPrivatePhotoDenied(session, photoId) {
  for (const type of ['read', 'remove', 'exportFile']) {
    const error = await photoRequest(session, { type, photoId }, 404)
    assert.deepEqual(Object.keys(error), ['error'])
  }
}

async function verifyOwnerCannotAccessPhoto(browser, fixture, photoId) {
  await fixture.acceptPlan('owner')
  const owner = await authenticate(browser, fixture, 'owner')
  try {
    const { view } = owner.requests[0].result
    assert.equal(view.status, 'active')
    assert.equal(view.role, 'owner')
    assert.equal(view.family?.id, fixture.familyId)
    await owner.page.getByRole('button', { name: 'Progreso', exact: true }).click()
    await owner.page.getByRole('button', { name: 'Fotos de Progreso', exact: true }).click()
    const dialog = owner.page.getByRole('dialog', { name: 'Fotos de Progreso', exact: true })
    await expect(dialog.getByText('Aún no tienes fotos de progreso.', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('img')).toHaveCount(0)
    await expectPrivatePhotoDenied(owner, photoId)
    verifyTransport(owner)
  } finally {
    await owner.page.close()
  }
}

async function verifySeparateFamilyPhotos(browser, fixture, ana, anaPhoto) {
  const baseline = fixture.photoObjectCount()
  const admin = await authenticate(browser, fixture, 'otherAdmin', { invite: await fixture.inviteOtherAdmin() })
  try {
    await acceptInvitation(admin.page)
    await expect(admin.page.getByRole('button', { name: 'Crear familia', exact: true })).toBeVisible()
    const group = await fixture.createOtherFamily()
    assert.equal(group.role, 'admin')
    assert.notEqual(group.family.id, anaPhoto.familyId)
    await admin.page.reload()
    await admin.page.getByRole('button', { name: 'Mi perfil', exact: true }).click()
    const profile = admin.page.getByRole('dialog', { name: 'Mi perfil', exact: true })
    await expect(profile.getByText('Mi cuenta', { exact: true })).toBeVisible()
    await expect(profile.getByRole('button', { name: 'Preparar APK de Android', exact: true })).toHaveCount(0)
    assert.equal(admin.requests.filter(({ type }) => type === 'view').at(-1)?.result.view.androidDownloadAvailable, undefined)
    await profile.getByRole('button', { name: 'Cerrar', exact: true }).click()
    await admin.page.getByRole('button', { name: 'Progreso', exact: true }).click()
    await admin.page.getByRole('button', { name: 'Fotos de Progreso', exact: true }).click()
    const dialog = admin.page.getByRole('dialog', { name: 'Fotos de Progreso', exact: true })
    await expect(dialog.getByText('Aún no tienes fotos de progreso.', { exact: true })).toBeVisible()

    const own = await photoRequest(admin, { type: 'reserve', date: anaPhoto.date })
    assert.equal(own.familyId, group.family.id)
    assert.notEqual(own.photoId, anaPhoto.photoId)
    assert.deepEqual(await photoRequest(admin, { type: 'confirm', photoId: own.photoId, format: 'png', base64: peerPhoto }), own)
    assert.deepEqual(await photoRequest(admin, { type: 'list' }), [own])
    assert.deepEqual(await photoRequest(ana, { type: 'list' }), [anaPhoto])
    await expectPrivatePhotoDenied(admin, anaPhoto.photoId)
    await expectPrivatePhotoDenied(ana, own.photoId)

    assert.deepEqual(await photoRequest(admin, { type: 'remove', photoId: own.photoId }), { pending: true })
    assert.deepEqual(await photoRequest(admin, { type: 'list' }), [])
    assert.deepEqual(await fixture.retryPhotoCleanup(), { pendingProfiles: 0 })
    assert.equal(fixture.photoObjectCount(), baseline)
    assert.deepEqual((await photoRequest(ana, { type: 'read', photoId: anaPhoto.photoId })).entry, anaPhoto)
    verifyTransport(admin)
  } finally {
    await admin.page.close()
  }
}

async function verifyProgressPhotos(browser, fixture, ana, anaProfileId) {
  const peer = await authenticate(browser, fixture, 'outsider', { invite: await fixture.invitePeer() })
  try {
    await acceptInvitation(peer.page)
    await expect(peer.page.getByRole('form', { name: 'Cuestionario inicial' })).toBeVisible()
    const peerProfileId = verifyMembership(peer.requests.find(record => record.type === 'acceptInvite').result.view, fixture)
    assert.notEqual(peerProfileId, anaProfileId)

    const date = '2026-01-01'
    const list = session => photoRequest(session, { type: 'list' })
    const reserve = session => photoRequest(session, { type: 'reserve', date })
    const confirm = (session, photoId, base64) => photoRequest(session, { type: 'confirm', photoId, format: 'png', base64 })
    assert.deepEqual(await list(ana), [])
    const own = await reserve(ana)
    assert.equal(own.profileId, anaProfileId)
    assert.equal(own.familyId, fixture.familyId)
    assert.equal(own.date, date)
    assert.deepEqual(await list(ana), [])
    assert.deepEqual(await confirm(ana, own.photoId, testPhoto), own)
    assert.deepEqual(await list(ana), [own])

    const decoded = await photoRequest(ana, { type: 'read', photoId: own.photoId })
    assert.deepEqual(decoded.entry, own)
    assert.equal(decoded.file.format, 'png')
    const dimensions = await ana.page.evaluate(async data => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + data
      await image.decode()
      return [image.naturalWidth, image.naturalHeight]
    }, decoded.file.base64)
    assert.deepEqual(dimensions, [1, 1])
    assert.equal(fixture.photoObjectCount(), 1)
    await verifyOwnerCannotAccessPhoto(browser, fixture, own.photoId)
    await verifySeparateFamilyPhotos(browser, fixture, ana, own)
    assert.equal(fixture.photoObjectCount(), 1)
    assert.deepEqual(await list(ana), [own])

    assert.deepEqual(await list(peer), [])
    for (const type of ['read', 'remove']) {
      const error = await photoRequest(peer, { type, photoId: own.photoId }, 404)
      assert.deepEqual(Object.keys(error), ['error'])
    }
    assert.equal(fixture.photoObjectCount(), 1)
    const ownPeer = await reserve(peer)
    assert.equal(ownPeer.profileId, peerProfileId)
    assert.notEqual(ownPeer.photoId, own.photoId)
    assert.deepEqual(await confirm(peer, ownPeer.photoId, peerPhoto), ownPeer)
    assert.deepEqual(await list(peer), [ownPeer])
    assert.deepEqual(await list(ana), [own])
    assert.equal(fixture.photoObjectCount(), 2)

    assert.deepEqual(await photoRequest(ana, { type: 'remove', photoId: own.photoId }), { pending: true })
    assert.deepEqual(await list(ana), [])
    await photoRequest(ana, { type: 'read', photoId: own.photoId }, 404)
    assert.deepEqual(await list(peer), [ownPeer])
    assert.equal(fixture.photoObjectCount(), 2)
    assert.deepEqual(await fixture.retryPhotoCleanup(), { pendingProfiles: 0 })
    assert.equal(fixture.photoObjectCount(), 1)
    const peerRead = await photoRequest(peer, { type: 'read', photoId: ownPeer.photoId })
    assert.deepEqual(peerRead.entry, ownPeer)
    assert.notEqual(peerRead.file.base64, decoded.file.base64)
    await photoRequest(peer, { type: 'read', photoId: own.photoId }, 404)
    const remaining = await verifyProgressPhotoPanel(browser, fixture, ana, peer, ownPeer)
    await verifyPhotoExportAfterLeaving(peer, ana, peerRead, remaining.photoId)
    assert.equal(fixture.photoObjectCount(), 2)
    await verifyPhotoRejoinAndErasure(browser, fixture, ana, peerRead, remaining.photoId)
    return remaining.url
  } finally {
    try { verifyTransport(peer) } finally { await peer.page.close() }
  }
}

async function expectReleasedPhoto(page, url) {
  await expect.poll(() => page.evaluate(async src => {
    try {
      await fetch(src)
      return false
    } catch {
      return true
    }
  }, url)).toBe(true)
}

async function verifyProgressPhotoPanel(browser, fixture, ana, peer, ownPeer) {
  await fixture.acceptPlan('invitee')
  await fixture.acceptPlan('outsider')
  for (const { page } of [ana, peer]) {
    await page.reload()
    await page.getByRole('button', { name: 'Progreso', exact: true }).click()
  }
  const openButton = ({ page }) => page.getByRole('button', { name: 'Fotos de Progreso', exact: true })
  const panel = ({ page }) => page.getByRole('dialog', { name: 'Fotos de Progreso', exact: true })
  const dialog = panel(ana)
  const first = dialog.getByRole('combobox', { name: 'Primera fecha' })
  const second = dialog.getByRole('combobox', { name: 'Segunda fecha' })
  const img = side => dialog.getByRole('img', { name: new RegExp('^' + side + ' foto de progreso del ') })
  async function loadImage(side, width = 1, height = 1) {
    const image = img(side)
    await expect(image).toBeVisible()
    return image.evaluate(async (element, { width, height }) => {
      await element.decode()
      if (element.naturalWidth !== width || element.naturalHeight !== height || !element.src.startsWith('blob:')) {
        throw new Error('La vista no muestra la foto privada con la orientación esperada.')
      }
      return element.src
    }, { width, height })
  }
  const pngInput = { name: 'progreso-ficticio.png', mimeType: 'image/png', buffer: Buffer.from(testPhoto, 'base64') }
  const jpegInput = { name: 'camara-ficticia.jpg', mimeType: 'image/jpeg', buffer: cameraPhoto }
  async function selectPhoto(date, file) {
    await dialog.getByRole('button', { name: 'Agregar foto', exact: true }).click()
    await dialog.getByLabel('Fecha de la foto', { exact: true }).fill(date)
    await dialog.getByLabel('Archivo de foto', { exact: true }).setInputFiles(file)
  }
  async function upload(date, file, expireReservation = false) {
    const since = ana.requests.length
    await selectPhoto(date, file)
    const save = dialog.getByRole('button', { name: 'Guardar foto', exact: true })
    if (expireReservation) fixture.expireNextPhotoReservation()
    await save.click()
    if (expireReservation) {
      await expect(dialog.getByRole('alert')).toHaveText(/La reserva de la foto ya no está disponible/)
      assert.deepEqual(ana.requests.slice(since).filter(({ type }) => type === 'reserve' || type === 'confirm')
        .map(({ type, status }) => [type, status]), [['reserve', 200], ['confirm', 410]])
      await save.click()
    }
    await expect(dialog.getByText('Foto guardada.', { exact: true })).toBeVisible()
    if (expireReservation) {
      const reservations = ana.requests.slice(since).filter(({ type }) => type === 'reserve')
      assert.equal(reservations.length, 2)
      assert.notEqual(reservations[0].result.photoId, reservations[1].result.photoId)
    }
    const added = ana.requests.slice(since).find(({ type, status }) => type === 'confirm' && status === 200)?.result
    assert.equal(added?.date, date)
    await expect.poll(() => first.locator('option').evaluateAll(options => options.map(option => option.value)))
      .toContain(added.photoId)
    return added.photoId
  }

  await openButton(ana).click()
  await expect(dialog.getByText('Aún no tienes fotos de progreso.', { exact: true })).toBeVisible()
  const beforeCancel = ana.requests.length
  await selectPhoto('2026-01-17', jpegInput)
  await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(dialog.getByLabel('Archivo de foto', { exact: true })).toHaveCount(0)
  assert(!ana.requests.slice(beforeCancel).some(({ type }) => type === 'reserve' || type === 'confirm'))

  const older = await upload('2026-01-03', pngInput)
  await first.selectOption(older)
  const olderUrl = await loadImage('Primera')
  const newer = await upload('2026-01-17', jpegInput, true)
  await second.selectOption(newer)
  const newerUrl = await loadImage('Segunda', 40, 60)
  const stored = await photoRequest(ana, { type: 'read', photoId: newer })
  assert.equal(stored.file.format, 'jpeg')
  const metadata = await sharp(Buffer.from(stored.file.base64, 'base64')).metadata()
  assert.equal(metadata.orientation, undefined)
  assert.equal(metadata.exif, undefined)
  assert.deepEqual([metadata.width, metadata.height], [40, 60])
  assert.notEqual(older, newer)
  await dialog.getByRole('button', { name: 'Comparar', exact: true }).click()
  await expect(dialog.getByText(/Comparas las fotos del 3 de enero de 2026 y del 17 de enero de 2026/)).toBeVisible()
  assert.equal(fixture.photoObjectCount(), 3)

  const beforePeer = peer.requests.length
  await openButton(peer).click()
  const peerDates = panel(peer).getByRole('combobox', { name: 'Primera fecha' })
  await expect(peerDates).toBeEnabled()
  await expect(panel(peer).getByRole('img')).toHaveCount(0)
  assert.deepEqual(await peerDates.locator('option').evaluateAll(options => options.map(option => option.value)),
    ['', ownPeer.photoId])
  const peerPhotoRequests = peer.requests.slice(beforePeer).filter(({ type }) => type === 'list' || type === 'read')
  assert(peerPhotoRequests.length > 0)
  for (const { type, result } of peerPhotoRequests) {
    assert.equal(type, 'list')
    assert.deepEqual(result, [ownPeer])
  }
  await panel(peer).getByRole('button', { name: 'Cerrar', exact: true }).click()

  await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expectReleasedPhoto(ana.page, olderUrl)
  await expectReleasedPhoto(ana.page, newerUrl)
  await openButton(ana).click()
  await expect(first).toBeEnabled()
  await expect(first).toHaveValue('')
  await expect(second).toHaveValue('')
  await expect(dialog.getByRole('img')).toHaveCount(0)
  await first.selectOption(older)
  await loadImage('Primera')
  await second.selectOption(newer)
  const toRemove = await loadImage('Segunda', 40, 60)
  const priorRemovals = ana.requests.filter(({ type }) => type === 'remove').length
  await dialog.getByRole('button', { name: 'Eliminar segunda foto' }).click()
  const confirm = dialog.getByRole('button', { name: 'Confirmar eliminación', exact: true })
  await expect(confirm).toBeVisible()
  assert.equal(ana.requests.filter(({ type }) => type === 'remove').length, priorRemovals)
  const mirror = await authenticate(browser, fixture, 'invitee')
  try {
    await mirror.page.getByRole('button', { name: 'Progreso', exact: true }).click()
    await openButton(mirror).click()
    const mirrorDialog = panel(mirror)
    const mirrorSecond = mirrorDialog.getByRole('combobox', { name: 'Segunda fecha' })
    const mirrorImage = mirrorDialog.getByRole('img', { name: /^Segunda foto de progreso del / })
    await mirrorSecond.selectOption(newer)
    await expect(mirrorImage).toBeVisible()
    const mirrorUrl = await mirrorImage.evaluate(async image => {
      await image.decode()
      return image.src
    })

    await confirm.click()
    await expect(dialog.getByText('La foto ya no está visible. El borrado sigue pendiente.', { exact: true })).toBeVisible()
    const beforeResume = mirror.requests.length
    await mirror.page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(() => mirror.requests.slice(beforeResume).some(({ type, status, result }) =>
      type === 'list' && status === 200 && result.some(({ photoId }) => photoId === older) &&
      !result.some(({ photoId }) => photoId === newer))).toBe(true)
    await expect(mirrorDialog).toBeVisible()
    await expect(mirrorSecond).toHaveValue('')
    await expect(mirrorSecond.locator('option[value="' + newer + '"]')).toHaveCount(0)
    await expect(mirrorImage).toHaveCount(0)
    await expectReleasedPhoto(mirror.page, mirrorUrl)
    assert(!mirror.requests.slice(beforeResume).some(({ type }) => type === 'remove'))
    verifyTransport(mirror)
  } finally {
    await mirror.page.close()
  }
  await expect(second).toHaveValue('')
  await expect(second.locator('option[value="' + newer + '"]')).toHaveCount(0)
  await expect(img('Segunda')).toHaveCount(0)
  await expectReleasedPhoto(ana.page, toRemove)
  await photoRequest(ana, { type: 'read', photoId: newer }, 404)
  assert.equal(fixture.photoObjectCount(), 3)
  assert.deepEqual(await fixture.retryPhotoCleanup(), { pendingProfiles: 0 })
  assert.equal(fixture.photoObjectCount(), 2)
  assert.deepEqual((await photoRequest(ana, { type: 'list' })).map(({ photoId }) => photoId), [older])
  assert.deepEqual(await photoRequest(peer, { type: 'list' }), [ownPeer])
  return { photoId: older, url: await loadImage('Primera') }
}

async function verifyPhotoExportAfterLeaving(peer, ana, peerRead, anaPhotoId) {
  const { page, requests } = peer
  const { date, photoId } = peerRead.entry
  const ownEntry = { date, photoId }
  const filename = 'homegym-foto-' + date + '.png'
  const expectedBytes = Buffer.from(peerRead.file.base64, 'base64')
  const before = requests.length
  await page.getByRole('button', { name: 'Mi perfil', exact: true }).click()
  await page.getByRole('dialog', { name: 'Mi perfil', exact: true })
    .getByRole('button', { name: 'Salir de la familia', exact: true }).click()
  await page.getByRole('button', { name: 'Confirmar salida', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Tu historial se conserva' })).toBeVisible()
  const left = requests.slice(before).find(({ type }) => type === 'leave')
  assert.equal(left?.status, 200)
  assert.equal(left.result.view.status, 'inactive')
  await expect(page.getByRole('button', { name: 'Fotos de Progreso', exact: true })).toHaveCount(0)
  await photoRequest(peer, { type: 'list' }, 403)
  assert.deepEqual(Object.keys(await photoRequest(peer, { type: 'exportFile', photoId: anaPhotoId }, 404)), ['error'])

  const account = page.getByRole('heading', { name: 'Mi cuenta', exact: true }).locator('..')
  await account.getByRole('button', { name: 'Descargar mis fotos', exact: true }).click()
  const exportPanel = page.getByRole('region', { name: 'Descarga privada de fotos', exact: true })
  const downloadButton = exportPanel.getByRole('button', { name: /^Descargar foto del 1 de enero de 2026, fila 1$/ })
  await expect(downloadButton).toBeEnabled()
  await expect(exportPanel.getByRole('button', { name: /^Descargar foto del / })).toHaveCount(1)
  const exported = requests.slice(before).find(({ type }) => type === 'exportPage')
  assert.equal(exported?.status, 200)
  assert.deepEqual(exported.result, { entries: [ownEntry] })

  const beforeDownload = requests.length
  if (page.context().browser()?.browserType().name() === 'webkit') {
    // Leer el Blob que la UI entrega al navegador, sin depender del evento de descarga de WebKit.
    await page.evaluate(() => {
      const create = URL.createObjectURL
      URL.createObjectURL = function (blob) {
        URL.createObjectURL = create
        window.homeGymFixturePhotoBytes = blob.arrayBuffer().then(bytes => Array.from(new Uint8Array(bytes)))
        return Reflect.apply(create, URL, [blob])
      }
    })
    await downloadButton.click()
    await expect(exportPanel.getByText('Se inició la descarga de la foto.', { exact: true })).toBeVisible()
    const bytes = await page.evaluate(() => window.homeGymFixturePhotoBytes)
    assert.deepEqual(Buffer.from(bytes), expectedBytes)
  } else {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), downloadButton.click()])
    assert.equal(download.suggestedFilename(), filename)
    assert.deepEqual(await readFile(await download.path()), expectedBytes)
  }
  const file = requests.slice(beforeDownload).find(({ type }) => type === 'exportFile')
  assert.equal(file?.status, 200)
  assert.deepEqual(file.result, { entry: ownEntry, file: peerRead.file })
  await expect(ana.page.getByRole('dialog', { name: 'Fotos de Progreso' })).toBeVisible()
  const anaPhotos = await photoRequest(ana, { type: 'list' })
  assert.deepEqual(anaPhotos.map(({ photoId: id }) => id), [anaPhotoId])
  const anaPhoto = await photoRequest(ana, { type: 'read', photoId: anaPhotoId })
  assert.notEqual(anaPhoto.file.base64, peerRead.file.base64)
}

async function verifyPhotoRejoinAndErasure(browser, fixture, ana, peerRead, anaPhotoId) {
  const returning = await authenticate(browser, fixture, 'outsider', { invite: await fixture.invitePeer() })
  const { page, requests } = returning
  try {
    assert.equal(requests[0].result.view.status, 'inactive')
    await photoRequest(returning, { type: 'list' }, 403)
    const age = page.getByLabel('Edad en años cumplidos')
    await expect(age).toHaveValue('25')
    await expect(age).not.toBeEditable()
    await page.getByRole('button', { name: 'Aceptar invitación' }).click()
    await page.getByRole('button', { name: 'Progreso', exact: true }).click()
    const rejoined = requests.find(({ type }) => type === 'acceptInvite')
    assert.equal(rejoined?.status, 200)
    verifyMembership(rejoined.result.view, fixture, peerRead.entry.profileId)

    await page.getByRole('button', { name: 'Fotos de Progreso', exact: true }).click()
    const gallery = page.getByRole('dialog', { name: 'Fotos de Progreso', exact: true })
    const firstPhoto = gallery.getByRole('combobox', { name: 'Primera fecha' })
    await expect(firstPhoto).toBeEnabled()
    assert.deepEqual(await firstPhoto.locator('option').evaluateAll(options => options.map(option => option.value)),
      ['', peerRead.entry.photoId])
    await firstPhoto.selectOption(peerRead.entry.photoId)
    await expect(gallery.getByRole('img', { name: /^Primera foto de progreso del / })).toBeVisible()
    assert.deepEqual(await photoRequest(returning, { type: 'read', photoId: peerRead.entry.photoId }), peerRead)
    await expectPrivatePhotoDenied(returning, anaPhotoId)
    await gallery.getByRole('button', { name: 'Cerrar', exact: true }).click()

    await page.getByRole('button', { name: 'Mi perfil', exact: true }).click()
    await page.getByRole('dialog', { name: 'Mi perfil', exact: true })
      .getByRole('button', { name: 'Eliminar mi cuenta', exact: true }).click()
    const deletion = page.getByRole('dialog', { name: 'Eliminar mi cuenta', exact: true })
    const confirm = deletion.getByRole('button', { name: 'Eliminar definitivamente', exact: true })
    await expect(confirm).toBeDisabled()
    await deletion.getByRole('checkbox', { name: 'Entiendo que perderé mi historial de forma permanente.' }).check()
    await confirm.click()
    await page.waitForURL(cognito + '/logout?*')
    assert.deepEqual(returning.signOuts, ['/logout'])
    await page.goto(base + '/')
    await expect(returning.login).toBeVisible()
    assert.equal(page.url(), base + '/')
    await expect(page.getByRole('button', { name: 'Fotos de Progreso', exact: true })).toHaveCount(0)
    const deleted = requests.find(({ type }) => type === 'delete')
    assert.equal(deleted?.status, 200)
    assert.equal(deleted.result.deletedProfileId, peerRead.entry.profileId)
    assert.equal(deleted.result.view.status, 'invitedOnly')
    const afterDeletion = await fixture.photoApi({
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', authorization: 'Bearer ' + returning.identityToken },
      body: JSON.stringify({ type: 'exportPage' }),
    })
    assert.equal(afterDeletion.statusCode, 403)
    assert.deepEqual(Object.keys(JSON.parse(afterDeletion.body)), ['error'])
    assert.equal(fixture.photoObjectCount(), 2)
    assert.deepEqual(await fixture.retryPhotoCleanup(), { pendingProfiles: 0 })
    assert.equal(fixture.photoObjectCount(), 1)
    assert.deepEqual((await photoRequest(ana, { type: 'list' })).map(({ photoId }) => photoId), [anaPhotoId])
    assert.equal((await photoRequest(ana, { type: 'read', photoId: anaPhotoId })).entry.photoId, anaPhotoId)
    verifyTransport(returning)
  } finally {
    await page.close()
  }
}

async function verifyAndroidPortal(session, fixture) {
  const { page, requests, downloads } = session
  await page.getByRole('button', { name: 'Mi perfil', exact: true }).click()
  const profile = page.getByRole('dialog', { name: 'Mi perfil', exact: true })
  const prepare = profile.getByRole('button', { name: 'Preparar APK de Android', exact: true })
  const link = profile.getByRole('link', { name: 'Descargar HomeGym 0.15.0', exact: true })
  await expect(prepare).toBeEnabled()
  await expect(link).toHaveCount(0)
  assert(!requests.some(request => request.type === 'android-download'))

  const startedAt = Date.now()
  await prepare.click()
  await expect(link).toBeVisible()
  const prepared = requests.filter(request => request.type === 'android-download')
  assert.equal(prepared.length, 1)
  assert.equal(prepared[0].method, 'POST')
  assert.deepEqual(prepared[0].command, {})
  assert.equal(prepared[0].status, 200)
  const { url, version, versionCode, expiresAt, sha256 } = prepared[0].result
  assert.equal(version, '0.15.0')
  assert.equal(versionCode, 15)
  assert.equal(sha256, createHash('sha256').update(fixture.androidArtifact.bytes).digest('hex'))
  assert(expiresAt >= Math.floor(startedAt / 1000) * 1000 + 120000 && expiresAt <= Date.now() + 120000)
  const signed = new URL(url)
  assert.equal(signed.origin, fixture.androidArtifact.origin)
  assert.equal(signed.pathname, fixture.androidArtifact.path)
  assert.equal(signed.searchParams.get('versionId'), fixture.androidArtifact.versionId)
  assert.equal(signed.searchParams.get('response-content-type'), 'application/vnd.android.package-archive')
  assert.equal(signed.searchParams.get('response-content-disposition'), 'attachment; filename="' + fixture.androidArtifact.filename + '"')
  assert.equal(signed.searchParams.get('response-cache-control'), 'private, no-store')
  assert.equal(signed.searchParams.get('X-Amz-Expires'), '120')
  assert.equal(signed.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256')
  assert.match(signed.searchParams.get('X-Amz-Signature') ?? '', /^[0-9a-f]{64}$/)
  await expect(link).toHaveAttribute('href', url)
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', /\bnoreferrer\b/)
  await expect(page).toHaveURL(base + '/')
  assert.equal(downloads.length, 0)

  // WebKit no emite el evento de descarga para este adjunto interceptado.
  // Verifica los bytes con una petición explícita después de comprobar el enlace.
  let bytes
  if (page.context().browser()?.browserType().name() === 'webkit') {
    const data = await page.evaluate(async href => {
      const response = await fetch(href, { credentials: 'omit', referrerPolicy: 'no-referrer' })
      if (!response.ok) throw new Error('No se pudo leer el archivo ficticio.')
      return Array.from(new Uint8Array(await response.arrayBuffer()))
    }, url)
    bytes = Buffer.from(data)
  } else {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      link.click(),
    ])
    assert.equal(download.suggestedFilename(), fixture.androidArtifact.filename)
    bytes = await readFile(await download.path())
  }
  assert.deepEqual(bytes, fixture.androidArtifact.bytes)
  assert.equal(downloads.length, 1)
  assert.equal(downloads[0].authorization, undefined)
  assert.equal(downloads[0].cookie, undefined)
  assert.equal(downloads[0].referer, undefined)
  await page.clock.fastForward(121_000)
  await expect(link).toHaveCount(0)
  await expect(prepare).toBeEnabled()
  assert.equal(downloads.length, 1)
  await profile.getByRole('button', { name: 'Cerrar', exact: true }).click()
}

async function clearOptionalWeight(session, form) {
  const button = name => form.getByRole('button', { name, exact: true })
  const radio = name => form.getByRole('radio', { name, exact: true })
  const weight = form.getByRole('spinbutton', { name: /^Peso \(/ })
  const height = form.getByRole('spinbutton', { name: 'Estatura (cm)', exact: true })
  await radio('Ganar fuerza').check()
  await button('Continuar').click()
  for (const name of ['¿Qué zonas quieres trabajar?', '¿Qué capacidades quieres mejorar?', '¿Cuál será tu próxima meta?']) {
    await expect(form.getByRole('heading', { name, exact: true })).toBeVisible()
    await button('Responder después').click()
  }
  await radio('Principiante').check()
  await button('Continuar').click()
  await button('Kilogramos (kg)').click()
  await weight.fill('73')
  await button('Continuar').click()
  await height.fill('172')
  const beforeBack = session.requests.length
  await button('Atrás').click()
  await expect(weight).toHaveValue('73')
  const stored = session.requests.slice(beforeBack).find(record => record.type === 'planner')
  assert.equal(stored?.status, 200)
  assert.equal(stored.result.view.snapshot.answers.weightKg, 73)
  assert.equal(stored.result.view.snapshot.answers.heightCm, 172)

  const beforeClear = session.requests.length
  await weight.fill('')
  await button('Continuar').click()
  await expect(height).toHaveValue('172')
  const receipt = session.requests.slice(beforeClear).find(record => record.type === 'planner')
  assert.equal(receipt?.status, 200)
  assert(!Object.hasOwn(receipt.result.view.snapshot.answers, 'weightKg'))
  assert.equal(receipt.result.view.snapshot.answers.heightCm, 172)
  return receipt.result.view.snapshot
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
    assert(!Object.hasOwn(wrong.requests[0].result.view, 'recoveryAvailable'))
    assert(!Object.hasOwn(wrong.requests[0].result.view, 'androidDownloadAvailable'))
    assert.equal(wrong.requests[0].result.view.family, undefined)
    assert.equal(wrong.requests[0].result.view.snapshot, undefined)
    await expect(wrong.page.getByRole('button', { name: 'Recuperar mi cuenta', exact: true })).toHaveCount(0)
    await expect(wrong.page.getByRole('button', { name: 'Preparar APK de Android' })).toHaveCount(0)
    const denied = await wrong.page.evaluate(async ({ endpoint, token }) => {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'omit',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: '{}',
      })
      return { status: response.status, body: await response.json() }
    }, { endpoint: downloadEndpoint, token: wrong.identityToken })
    assert.equal(denied.status, 403)
    assert.equal(denied.body.url, undefined)
    assert.equal(wrong.downloads.length, 0)

    const correct = await authenticate(browser, fixture, 'invitee', { invite: true, invalidState: true })
    assert.equal(correct.requests[0].result.view.status, 'invitedOnly')
    await acceptInvitation(correct.page)
    const form = correct.page.getByRole('form', { name: 'Cuestionario inicial' })
    await expect(form).toBeVisible()
    const accepted = correct.requests.find(record => record.type === 'acceptInvite')
    assert.equal(accepted?.status, 200)
    assert.equal(accepted.result.view.androidDownloadAvailable, true)
    const profileId = verifyMembership(accepted.result.view, fixture)
    // Ana ya tiene una cuenta recuperable y Juan sigue siendo una identidad nueva.
    const recoveryStatus = await wrong.page.evaluate(async ({ endpoint, token, previousEmail }) => {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'omit',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'requestRecovery', previousEmail }),
      })
      return response.status
    }, { endpoint: testConfig.VITE_ACCOUNT_API, token: wrong.identityToken, previousEmail: fixture.identities.invitee.email })
    assert.equal(recoveryStatus, 403, 'El piloto debe rechazar la recuperación entre correos por defecto.')
    verifyTransport(wrong)
    await wrong.page.close()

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
    const cleared = await clearOptionalWeight(correct, form)
    await verifyAndroidPortal(correct, fixture)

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
    const freshForm = fresh.page.getByRole('form', { name: 'Cuestionario inicial' })
    const restoredHeight = freshForm.getByRole('spinbutton', { name: 'Estatura (cm)', exact: true })
    await expect(restoredHeight).toHaveValue('172')
    verifyMembership(fresh.requests[0].result.view, fixture, profileId)
    assert.deepEqual(fresh.requests[0].result.view.snapshot, cleared)
    await freshForm.getByRole('button', { name: 'Atrás', exact: true }).click()
    await expect(freshForm.getByRole('spinbutton', { name: /^Peso \(/ })).toHaveValue('')
    await freshForm.getByRole('button', { name: 'Continuar', exact: true }).click()
    await expect(restoredHeight).toHaveValue('172')
    verifyTransport(fresh)
    await fresh.page.close()

    const lastPhotoUrl = await verifyProgressPhotos(browser, fixture, correct, profileId)
    await correct.page.clock.fastForward((fixture.tokenExpiresInSeconds + 1) * 1000)
    await expect(correct.login).toBeVisible()
    await expect(form).toHaveCount(0)
    await expect(correct.page.getByRole('dialog', { name: 'Fotos de Progreso' })).toHaveCount(0)
    await expectReleasedPhoto(correct.page, lastPhotoUrl)
    verifyTransport(correct)
    console.log(name + ' · PKCE, recuperación desactivada, invitación, membresía, borrador, borrado de peso entre sesiones, descarga, fotos privadas entre familias, exportación, reingreso, baja y vencimiento verificados sin red externa.')
  } finally {
    await browser.close()
  }
}

await run('Chromium', chromium)
await run('WebKit', webkit)
