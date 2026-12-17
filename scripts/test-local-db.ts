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
import { parseCommand } from '../server/commands'
import { example } from '../tests/domain/example'
import { prepareAccountWorkout } from '../src/integration/prepare'
import { startSession, stepSession } from '../src/training/session'
import { workoutReport } from '../src/integration/sync'
import { dynamoStore } from '../server/store'
import type { AccountCommand } from '../src/contracts/accounts'
import { labProfiles } from '../src/contracts/lab'

const home = resolve(process.argv[2] ?? '')
assert(
  process.argv[2] && existsSync(join(home, 'DynamoDBLocal.jar')),
  'Indica la carpeta de DynamoDB Local.',
)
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
const store = dynamoStore(
  table,
  DynamoDBDocumentClient.from(db, {
    marshallOptions: { removeUndefinedValues: true },
  }),
)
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
  await db.send(
    new CreateTableCommand({
      TableName: table,
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
    }),
  )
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
} finally {
  db.destroy()
  emulator.kill()
}
