// Prueba opcional con DynamoDB Local. Solo usa datos sintéticos y credenciales ficticias.
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { DynamoDBClient, CreateTableCommand, ListTablesCommand } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { execute } from '../server/accounts'
import { createAndroidDownloadApi, createApi } from '../server/api'
import { accountKey } from '../server/accounts/model'
import { createAndroidRelease } from '../server/android-release'
import {
  cognitoSignupBlockKey, isCognitoSubRevoked, isCognitoSignupBlocked, pendingCognitoErasures, type CognitoErasureJob,
} from '../server/accounts/cognito-erasure'
import { runCognitoErasure, type CognitoErasureTransport } from '../server/accounts/cognito-erasure-worker'
import { createCognitoSignupGuard } from '../server/accounts/cognito-signup-guard'
import { progressPhotos, type PhotoCleanupTransport, type PhotoFile } from '../server/photos'
import { load as photoIndex, pendingProfiles } from '../server/photos/records'
import { parseCommand } from '../server/commands'
import { example } from '../tests/domain/example'
import { prepareAccountWorkout } from '../src/integration/prepare'
import { startSession, stepSession } from '../src/training/session'
import { workoutReport } from '../src/integration/sync'
import { dynamoStore } from '../server/store'
import type { AccountCommand, AccountResult } from '../src/contracts/accounts'
import { labProfiles } from '../src/contracts/lab'
import { coachBudget } from '../src/coach/budget'
import type { Journal } from '../src/progress/journal'
import { ana, owner, rosa } from '../tests/coach/fixtures'

const home = resolve(process.argv[2] ?? '')
assert(
  process.argv[2] && existsSync(join(home, 'DynamoDBLocal.jar')),
  'Indica la carpeta de DynamoDB Local.',
)
const syntheticPng: PhotoFile = { format: 'png', bytes: Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC',
  'base64',
) }
const listener = createServer()
await new Promise<void>((ok, fail) => listener.once('error', fail).listen(0, '127.0.0.1', ok))
const address = listener.address()
assert(address && typeof address !== 'string')
const { port } = address
await new Promise<void>((ok) => listener.close(() => ok()))
const endpoint = 'http://127.0.0.1:' + port
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java'
const emulator = spawn(
  java,
  [
    '-Djava.library.path=./DynamoDBLocal_lib',
    '-jar',
    'DynamoDBLocal.jar',
    '-port',
    String(port),
    '-inMemory',
    '-sharedDb',
    '-disableTelemetry',
    '-cors',
    endpoint,
  ],
  { cwd: home, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] },
)
const db = new DynamoDBClient({
  endpoint,
  region: 'us-east-1',
  maxAttempts: 1,
  credentials: { accessKeyId: 'HomeGymLocal', secretAccessKey: 'localFixture' },
})
const table = 'HomeGymTest-' + randomUUID()
const openStore = (name: string) => dynamoStore(
  name,
  DynamoDBDocumentClient.from(db, {
    marshallOptions: { removeUndefinedValues: true },
  }),
)
const store = openStore(table)
const call = (i: number, cmd: AccountCommand) =>
  store.run((tx) =>
    execute(
      tx,
      {
        identity: labProfiles[i],
        ownerSub: labProfiles[0].sub,
        allowTeens: false,
        now: Date.now(),
      },
      cmd,
    ),
  )
const snapshot = () => call(0, { type: 'view' })
const accept = (i: number, token: string) => call(i, { type: 'acceptInvite', age: 25, token })
async function invite(i: number, householdId?: string) {
  return (
    await call(0, { type: 'invite', role: 'member', email: labProfiles[i].email, householdId })
  ).invitationToken!
}
const createTable = (name: string) => db.send(new CreateTableCommand({
  TableName: name,
  KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
  AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }],
  BillingMode: 'PAY_PER_REQUEST',
}))

async function verifyAccountErasure() {
  // El flujo anterior conserva su propietario. Esta tabla usa identidades Cognito ficticias.
  const name = 'HomeGymErasureTest-' + randomUUID()
  await createTable(name)
  const accountStore = openStore(name)
  const poolId = 'us-east-1_LocalFixture'
  const identities = labProfiles.slice(0, 4).map((profile, i) => {
    const sub = randomUUID()
    const username = 'Google_Ficticio-' + (i === 2 ? 1 : i)
    return { ...profile, email: i === 2 ? labProfiles[1].email : profile.email,
      sub, cognito: { poolId, username, sub } }
  })
  const ownerSub = identities[0].sub
  const origin = 'https://local.example.test'
  const authorize = (currentStore: typeof accountStore, cognitoErasurePoolId?: string) => {
    const api = createApi({
      store: currentStore, origin, ownerSub, allowTeens: false, execute, cognitoErasurePoolId,
      async authenticate(token) {
        const identity = identities.find((_, i) => token === 'prueba-local-' + i)
        assert(identity)
        return identity
      },
    })
    return async (i: number, command: AccountCommand) => {
      const response = await api({
        method: 'POST',
        headers: { origin, authorization: 'Bearer prueba-local-' + i, 'content-type': 'application/json' },
        body: JSON.stringify(command),
      })
      return { status: response.statusCode, data: JSON.parse(response.body) as AccountResult }
    }
  }
  const post = authorize(accountStore, poolId)
  assert.equal((await post(0, { type: 'createFamily', name: 'Baja de prueba', household: 'Centro' })).status, 200)
  async function issue(i: number) {
    const { status, data } = await post(0, { type: 'invite', role: 'member', email: identities[i].email })
    assert.equal(status, 200)
    assert(data.invitationToken)
    return { type: 'acceptInvite', age: 25, token: data.invitationToken } as const
  }
  const adult = await post(1, await issue(1))
  const control = await post(3, await issue(3))
  assert.equal(adult.status, 200)
  assert.equal(control.status, 200)
  const profileId = adult.data.view.snapshot!.profile.id
  const { sub, username } = identities[1].cognito
  let photoObjects = 0
  const photos = progressPhotos(accountStore, {
    async put() { photoObjects++ },
    async get() { assert.fail('No se esperaba leer una foto.') },
    async delete() { assert.fail('No se esperaba borrar la foto en línea.') },
  }, Date.now, { cleanup: 'deferred' })
  const access = { identity: identities[1], ownerSub, allowTeens: false, now: Date.now() }
  const date = new Date(access.now).toISOString().slice(0, 10)
  const photo = await photos.reserve(access, date, 'UTC')
  await photos.confirm(access, photo.photoId, syntheticPng)
  assert.deepEqual(await accountStore.run(pendingProfiles), [])

  const erase = { type: 'delete', confirm: true } as const
  const localOnly = await authorize(accountStore)(3, erase)
  assert.equal(localOnly.status, 200)
  assert.equal(localOnly.data.deletedProfileId, control.data.view.snapshot?.profile.id)
  assert.deepEqual(await accountStore.run(pendingCognitoErasures), [])
  assert.equal(await accountStore.run(tx => isCognitoSubRevoked(tx, poolId, identities[3].sub)), false)

  const erased = await post(1, erase)
  assert.equal(erased.status, 200)
  assert.equal(erased.data.deletedProfileId, profileId)
  for (const value of [poolId, username, sub]) assert(!JSON.stringify(erased.data).includes(value))

  const observer = openStore(name)
  const [ref, extra] = await observer.run(pendingCognitoErasures)
  assert(ref && !extra)
  assert.equal(await observer.run(tx => tx.get(accountKey(profileId))), undefined)
  const index = await observer.run(tx => photoIndex(tx, profileId))
  assert.equal(index?.erasing, true)
  assert.deepEqual(index?.rows, [{ photoId: photo.photoId, date, state: 'deleting', until: 0 }])
  assert.equal(photoObjects, 1)
  assert.deepEqual(await observer.run(pendingProfiles), [profileId])
  const guard = createCognitoSignupGuard({
    userPoolId: poolId,
    isBlocked: (pool, user) => observer.run(tx => isCognitoSignupBlocked(tx, pool, user)),
  })
  const signup = { triggerSource: 'PreSignUp_ExternalProvider', userPoolId: poolId, userName: username.toUpperCase() }
  await assert.rejects(guard(signup), /autorizar el alta/)
  assert.equal(await observer.run(tx => isCognitoSubRevoked(tx, poolId, sub)), true)
  const reopened = authorize(observer, poolId)
  assert.equal((await reopened(1, { type: 'view' })).status, 401)
  assert.equal((await reopened(1, erase)).status, 401)
  const replacement = await issue(2)
  assert.equal((await reopened(2, replacement)).status, 409)

  const key = cognitoSignupBlockKey(poolId, username)
  let releaseLookup!: () => void
  const lookupReady = new Promise<void>(resolve => { releaseLookup = resolve })
  let lookups = 0
  let deletes = 0
  const transport: CognitoErasureTransport = {
    async lookup(pool, user) {
      lookups++
      assert.deepEqual([pool, user], [poolId, username])
      await lookupReady
      return { kind: 'found', sub }
    },
    async delete(pool, user) {
      deletes++
      assert.deepEqual([pool, user], [poolId, username])
      const submitted = await observer.run(tx => tx.get<CognitoErasureJob>(key))
      assert.equal(submitted?.jobId, ref.jobId)
      assert.equal(submitted.state, 'submitted')
      return 'deleted'
    },
  }
  const claims = [openStore(name), openStore(name)].map(worker => runCognitoErasure(worker, transport, ref))
  try {
    const busy = await Promise.race([...claims, wait(5_000, { status: 'timeout' }, { ref: false })])
    assert.deepEqual(busy, { status: 'needsReview' })
  } finally {
    releaseLookup()
  }
  assert.deepEqual((await Promise.all(claims)).map(result => result.status).sort(), ['closed', 'needsReview'])
  assert.deepEqual([lookups, deletes], [1, 1])

  const after = openStore(name)
  assert.deepEqual(await after.run(pendingCognitoErasures), [])
  assert.deepEqual(await after.run(pendingProfiles), [profileId])
  assert.equal(await after.run(tx => isCognitoSubRevoked(tx, poolId, sub)), true)
  assert.equal(await after.run(tx => isCognitoSubRevoked(tx, poolId, identities[2].sub)), false)
  assert.equal(await guard(signup), signup)
  assert.equal((await authorize(after, poolId)(1, { type: 'view' })).status, 401)
  const accepted = await authorize(after, poolId)(2, replacement)
  assert.equal(accepted.status, 200)
  assert.equal(accepted.data.view.status, 'active')
  assert(accepted.data.view.snapshot)
  assert.notEqual(accepted.data.view.snapshot.profile.id, profileId)
  console.log('Baja con y sin Cognito, cola de fotos, reclamo único y revocación persistente verificados.')
}

async function verifyDownloadDuringDeparture() {
  const name = 'HomeGymDownloadTest-' + randomUUID()
  await createTable(name)
  const issuing = openStore(name)
  const membership = openStore(name)
  const ownerSub = labProfiles[0].sub
  const origin = 'https://piloto.example.test'
  const guest = labProfiles[1]
  const send = (i: number, command: AccountCommand) => membership.run(tx => execute(tx, {
    identity: labProfiles[i], ownerSub, allowTeens: false, now: Date.now(),
  }, command))
  const { view } = await send(0, { type: 'createFamily', name: 'Acacias', household: 'Centro' })
  const joinFamily = async () => {
    const invite = await send(0, { type: 'invite', role: 'member', email: guest.email })
    await send(1, { type: 'acceptInvite', token: invite.invitationToken!, age: 27 })
  }
  await joinFamily()

  let signatures = 0
  const url = 'https://homegym-fixture.s3.us-east-1.amazonaws.com/releases/fixture.apk?' +
    'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=' + '0'.repeat(64)
  const issue = createAndroidRelease({
    ANDROID_APK_BUCKET: 'homegym-fixture', ANDROID_APK_KEY: 'releases/fixture.apk',
    ANDROID_APK_VERSION_ID: 'fixture-15', ANDROID_APK_VERSION: '0.15.0', ANDROID_APK_VERSION_CODE: '15',
    ANDROID_APK_SHA256: 'a'.repeat(64), ANDROID_APK_FAMILIES: JSON.stringify([view.family!.id]),
  }, async () => {
    signatures++
    if (signatures === 1) {
      const left = await send(1, { type: 'leave', confirm: true })
      assert.equal(left.view.status, 'inactive')
    }
    return url
  })
  const api = createAndroidDownloadApi({
    store: issuing, origin, ownerSub, allowTeens: false,
    async authenticate(token) {
      assert.equal(token, guest.sub)
      return guest
    },
  }, issue)
  const download = () => api({ method: 'POST', headers: {
    origin, 'content-type': 'application/json', authorization: 'Bearer ' + guest.sub,
  }, body: '{}' })
  const denied = await download()
  assert.equal(denied.statusCode, 403)
  assert.deepEqual(JSON.parse(denied.body), { error: 'La descarga de Android no está disponible para esta cuenta.' })
  assert.equal((await download()).statusCode, 403)
  assert.equal(signatures, 1)

  await joinFamily()
  const permitted = await download()
  assert.equal(permitted.statusCode, 200)
  assert.equal(JSON.parse(permitted.body).url, url)
  assert.equal(signatures, 2)
  console.log('Descarga Android: salida durante la firma rechazada sin enlace y reingreso con permiso nuevo.')
}

async function verifyBoardDuringDeparture() {
  const name = 'HomeGymBoardTest-' + randomUUID()
  await createTable(name)
  const writer = openStore(name)
  const reader = openStore(name)
  const monday = '2026-12-14'
  const wednesday = '2026-12-16'
  let now = Date.parse(monday + 'T12:00:00-04:00')
  const access = (i: number) => ({ identity: labProfiles[i], ownerSub: labProfiles[0].sub, allowTeens: true, now })
  const send = (i: number, cmd: AccountCommand) => writer.run(tx => execute(tx, access(i), cmd))
  await send(0, { type: 'createFamily', name: 'Ceibas', household: 'Norte' })
  const { view } = await send(0, { type: 'addHousehold', name: 'Sur' })
  const south = view.family!.households.find(home => home.name === 'Sur')!

  async function join(i: number, age: number, role: 'member' | 'admin', householdId?: string) {
    const { invitationToken } = await send(0, { type: 'invite', role, email: labProfiles[i].email, householdId })
    assert(invitationToken)
    return (await send(i, { type: 'acceptInvite', age, token: invitationToken })).view
  }

  const adult = (await join(1, 18, 'member', south.id)).snapshot!.profile.id
  const teen = (await join(2, 16, 'member')).snapshot!.profile.id
  await join(3, 25, 'admin')
  await send(3, { type: 'createFamily', name: 'Palmas', household: 'Centro' })
  await send(1, { type: 'saveJournal', revision: 0, day: {
    date: monday, weight: { unit: 'kg', value: 45.359237 }, measures: { waist: 81.25 },
  } })
  await send(2, { type: 'saveJournal', revision: 0, day: { date: monday, weight: { unit: 'lb', value: 131.7 } } })
  now = Date.parse(wednesday + 'T12:00:00-04:00')
  await send(1, { type: 'saveJournal', revision: 1, day: {
    date: wednesday, weight: { unit: 'lb', value: 98 },
  } })
  const cmd = { type: 'familyBoard' } as const
  const outside = (await send(3, cmd)).board!
  assert(!outside.members.some(row => row.id === adult || row.id === teen))

  let projected!: () => void
  let resume!: () => void
  const prepared = new Promise<void>(resolve => { projected = resolve })
  const check = new Promise<void>(resolve => { resume = resolve })
  let reads = 0
  const opening = reader.run(async tx => {
    const result = await execute(tx, access(2), cmd)
    if (++reads === 1) {
      const visible = result.board!
      const weight = visible.members.find(row => row.id === adult)?.weight
      assert.deepEqual(weight, { unit: 'lb', initial: { value: 100 }, current: { value: 98 },
        thisWeek: { delta: -2, direction: 'Bajó' }, sinceStart: { delta: -2, direction: 'Bajó' } })
      assert.equal(visible.members.find(row => row.id === teen)?.weight, undefined)
      assert.doesNotMatch(JSON.stringify(visible), /81\.25|131\.7|adultObservedOn/)
      projected()
      await check
    }
    return result
  })
  try {
    await Promise.race([prepared, opening.then(() => assert.fail('El tablón respondió antes de probar la salida.')),
      wait(5_000, undefined, { ref: false }).then(() => assert.fail('El tablón no llegó al punto de control.'))])
    await send(1, { type: 'leave', confirm: true })
  } finally {
    resume()
  }
  const settled = (await opening).board!
  assert(reads >= 2, 'El adaptador debe revalidar la transacción después de la salida.')
  assert(!settled.members.some(row => row.id === adult))
  await assert.rejects(send(1, cmd), { status: 403 })
  const personal = (await send(1, { type: 'export' })).exported as { journal?: Journal } | undefined
  const privateDates = personal?.journal?.records.map(row => row.date)
  assert.deepEqual(privateDates, [monday, wednesday])
  console.log('Tablón adulto entre hogares sin fechas de peso, exportación privada y retiro concurrente verificados.')
}

async function verifyPhotoCleanup() {
  let now = Date.parse('2026-12-16T12:00:00-04:00')
  const date = '2026-12-16'
  const access = (i: number) => ({ identity: labProfiles[i], ownerSub: labProfiles[0].sub, allowTeens: false, now })
  const objects = new Map<string, PhotoFile>()
  const deleted: string[] = []
  const transport: PhotoCleanupTransport = {
    async put({ key, file }) {
      assert(!objects.has(key))
      objects.set(key, file)
    },
    async get({ key }) {
      const file = objects.get(key)
      assert(file)
      return file
    },
    async delete() { assert.fail('Una carga incierta requiere un borrado condicional.') },
    async deleteIfPresent({ key }) {
      deleted.push(key)
      return objects.delete(key) ? 'deleted' : 'absent'
    },
  }
  const restart = () => progressPhotos(openStore(table), transport, () => now, { cleanup: 'deferred' })
  const control = await restart().reserve(access(2), date)
  await restart().confirm(access(2), control.photoId, syntheticPng)

  type Upload = Parameters<PhotoCleanupTransport['put']>[0]
  let captured!: (upload: Upload) => void
  const sending = new Promise<Upload>(resolve => { captured = resolve })
  const producer = progressPhotos(openStore(table), {
    ...transport,
    put(upload) {
      captured(upload)
      // Al perder la respuesta, el limpiador solo puede usar lo que quedó en DynamoDB.
      return new Promise<void>(() => {})
    },
  }, () => now, { cleanup: 'deferred' })
  const pending = await producer.reserve(access(1), date)
  const confirmation = producer.confirm(access(1), pending.photoId, syntheticPng)
  const { key, file } = await Promise.race([sending,
    confirmation.then(() => assert.fail('La confirmación respondió sin recibo de escritura.'))])

  const queue = () => openStore(table).run(pendingProfiles)
  const index = () => openStore(table).run(tx => photoIndex(tx, pending.profileId))
  assert.equal((await index())?.rows[0]?.state, 'uploading')
  assert.deepEqual(await queue(), [pending.profileId])
  assert.deepEqual(await restart().retryPending(), { pendingProfiles: 1 })
  assert.deepEqual(deleted, [])

  now += 60_000
  assert.deepEqual(await restart().retryPending(), { pendingProfiles: 1 })
  assert.deepEqual(deleted, [key])
  assert.equal((await index())?.rows[0]?.lastDelete, 'absent')
  assert.equal((await index())?.rows[0]?.putUncertain, true)
  objects.set(key, file)

  const reader = restart()
  assert.deepEqual(await reader.list(access(1)), [])
  await assert.rejects(reader.read(access(1), pending.photoId), { status: 404 })
  assert.deepEqual(await reader.exportPage(access(1)), { entries: [] })
  assert.deepEqual(await restart().retryPending(), { pendingProfiles: 0 })
  assert.deepEqual(await queue(), [])
  assert.deepEqual(deleted, [key, key])
  assert(!objects.has(key))
  assert.deepEqual(await restart().list(access(2)), [control])
  const { file: preserved } = await restart().read(access(2), control.photoId)
  assert.equal(preserved.format, syntheticPng.format)
  assert.deepEqual(Buffer.from(preserved.bytes), Buffer.from(syntheticPng.bytes))
  console.log('La cola de fotos sobrevivió a un PUT incierto y solo retiró el objeto tras confirmar el borrado.')
}

async function verifyProviderPause() {
  const clock = () => Date.UTC(2027, 0, 31, 23, 59)
  const pauseKey = 'coach:provider-pause:fixture.model-v1:0'
  const writer = coachBudget(openStore(table), clock)
  await writer.setLimit(owner, 'global', 300)
  await writer.setLimit(owner, { familyId: 'norte' }, 200)
  await writer.setLimit(owner, { familyId: 'sur' }, 200)
  const rate = { modelId: 'fixture.model-v1:0', inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 1_000_000,
    maxInputTokens: 60, maxOutputTokens: 40 }
  const first = { id: 'prueba-a', channel: 'text' as const, maximum: 100,
    provider: { attemptId: 'intento-a', rateVersion: 'tarifa-a', rate } }
  const second = { ...first, id: 'prueba-b', provider: { ...first.provider, attemptId: 'intento-b' } }
  assert.equal((await writer.reserve(ana, first)).state, 'held')

  let read!: () => void
  let resume!: () => void
  const prepared = new Promise<void>(resolve => { read = resolve })
  const paused = new Promise<void>(resolve => { resume = resolve })
  let reads = 0
  const reader = openStore(table)
  const racing = coachBudget({ run: fn => reader.run(tx => fn({
    ...tx,
    async get<T>(key: string) {
      const result = await tx.get<T>(key)
      if (key === pauseKey && ++reads === 1) {
        assert.equal(result, undefined)
        read()
        await paused
      }
      return result
    },
  })) }, clock).reserve(rosa, second)
  try {
    await Promise.race([prepared, racing.then(() => assert.fail('La reserva no llegó al punto de control.')),
      wait(5_000, undefined, { ref: false }).then(() => assert.fail('Se agotó la espera de la reserva.'))])
    await writer.pauseProvider(first.id, first.provider)
  } finally {
    resume()
  }
  assert.deepEqual(await racing, { start: false, state: 'denied', providerPaused: true, period: '2027-01' })
  assert(reads >= 2, 'La reserva debe reevaluar la pausa después del conflicto.')
  const restarted = coachBudget(openStore(table), () => Date.UTC(2027, 1, 1))
  assert.equal((await restarted.usage(owner, 'sur')).global.carriedHeld, 100)
  assert.equal((await restarted.usage(owner, 'sur')).family.carriedHeld, 0)
  await restarted.reconcile(first.id, { ...first.provider, source: 'fixture', evidenceId: 'recibo-a', kind: 'usage', actual: 81 })
  assert.equal((await restarted.usage(owner, 'sur')).global.carriedHeld, 0)
  assert.equal((await writer.usage(owner, 'norte')).global.spent, 81)
  const retried = { ...second, id: 'prueba-c', provider: { ...second.provider, attemptId: 'intento-c' } }
  assert.equal((await restarted.reserve(rosa, retried)).providerPaused, true)
  console.log('DynamoDB Local · una reserva concurrente leyó de nuevo la pausa, que siguió vigente al cambiar de mes.')
}

try {
  for (let i = 0; ; i++) {
    try {
      await db.send(new ListTablesCommand({}))
      break
    } catch (e) {
      if (i > 60 || emulator.exitCode !== null) throw e
      await wait(250)
    }
  }
  await createTable(table)
  await call(0, { type: 'createFamily', name: 'Prueba', household: 'Norte' })
  const south = (await call(0, { type: 'addHousehold', name: 'Sur' })).view.family!.households[1].id
  for (const i of [1, 2, 3]) await accept(i, await invite(i))
  const first = await invite(4)
  const second = await invite(5, south)
  const attempts = await Promise.allSettled([accept(4, first), accept(5, second)])
  const won = attempts.findIndex((a) => a.status === 'fulfilled')
  assert(won >= 0)
  const denied = attempts[1 - won]
  assert(denied.status === 'rejected' && denied.reason.status === 409)
  const result = await snapshot()
  assert.equal(result.view.family?.members.length, 5)
  assert.equal(result.view.invitations?.length, 1)
  const other = won === 0 ? 5 : 4
  assert.equal((await call(other, { type: 'view' })).view.status, 'invitedOnly')
  await call(4 + won, { type: 'leave', confirm: true })
  await accept(other, other === 4 ? first : second)
  assert.equal((await snapshot()).view.family?.members.length, 5)
  await assert.rejects(accept(4 + won, won === 0 ? first : second))
  const draft = await call(1, {
    type: 'planner',
    revision: 0,
    action: { type: 'generate', answers: example },
  })
  const { view } = await call(1, {
    type: 'planner',
    revision: draft.view.snapshot!.revision,
    action: { type: 'accept' },
  })
  const profileId = view.snapshot!.profile.id
  const plan = prepareAccountWorkout(view, view.snapshot!.active!.days[0].date, { minutes: 10 })
  const atMs = Date.now()
  const current = startSession(profileId, plan, atMs - plan.durationMs)
  const session = stepSession(current, {
    type: 'command',
    source: 'touch',
    atMs,
    id: 'fin',
    command: {
      type: 'feedback',
      feedback: { difficulty: 'Adecuada', feeling: 'Prueba' },
    },
  }).session
  const idempotencyKey = randomUUID()
  const report = workoutReport(profileId, { idempotencyKey, session })
  const command = parseCommand(JSON.stringify({ type: 'recordWorkout', idempotencyKey, report }))
  const receipts = await Promise.all([call(1, command), call(1, command)])
  assert.equal(receipts[0].receipt?.idempotencyKey, idempotencyKey)
  assert.deepEqual(receipts[1].receipt, receipts[0].receipt)
  assert.equal((await call(1, { type: 'workoutHistory' })).workouts?.length, 1)
  assert.equal((await call(0, { type: 'workoutHistory' })).workouts?.length, 0)
  await assert.rejects(call(2, command))
  console.log('Cierre concurrente único e historial privado verificados.')
  console.log(
    'DynamoDB Local · dos hogares, último cupo, conflicto 409, salida, reintento y enlace usado verificados.',
  )
  await verifyAccountErasure()
  await verifyDownloadDuringDeparture()
  await verifyBoardDuringDeparture()
  await verifyPhotoCleanup()
  await verifyProviderPause()
} finally {
  db.destroy()
  emulator.kill()
}
