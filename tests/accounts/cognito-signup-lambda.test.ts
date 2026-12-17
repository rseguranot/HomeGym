import { GetItemCommand } from '@aws-sdk/client-dynamodb'
import { afterEach, expect, it, vi } from 'vitest'
import { cognitoSignupBlockKey } from '../../server/accounts/cognito-erasure'
import { createCognitoSignupLambda, type CognitoSignupReader } from '../../server/cognito-signup-lambda'

const mocks = vi.hoisted(() => ({ created: vi.fn(), send: vi.fn() }))
vi.mock('@aws-sdk/client-dynamodb', async importOriginal => ({
  ...await importOriginal<typeof import('@aws-sdk/client-dynamodb')>(),
  DynamoDBClient: class {
    constructor(options: unknown) { mocks.created(options) }
    send(...args: unknown[]) { return mocks.send(...args) }
  },
}))

const userPoolId = 'us-east-1_Ficticio'
const username = 'Google_Identidad-Ficticia'
const table = 'HomeGymTest'
const denied = new Error('No se pudo autorizar el alta de Cognito.')
const env = { COGNITO_SIGNUP_GUARD: 'enabled', USER_POOL_ID: userPoolId, TABLE_NAME: table }
const event = Object.freeze({
  triggerSource: 'PreSignUp_ExternalProvider', userPoolId, userName: username,
  request: Object.freeze({ userAttributes: Object.freeze({ email: 'alta-ficticia@example.test' }) }),
  response: Object.freeze({ autoConfirmUser: false }),
})

afterEach(() => {
  vi.resetAllMocks()
  vi.useRealTimers()
})

it.each([undefined, 'disabled', 'true', 'ENABLED'])('deniega con la bandera %s sin abrir DynamoDB', async flag => {
  const read = vi.fn<CognitoSignupReader>()
  const config = { ...env, COGNITO_SIGNUP_GUARD: flag }
  await expect(createCognitoSignupLambda(config, read)(event)).rejects.toEqual(denied)
  await expect(createCognitoSignupLambda(config)(event)).rejects.toEqual(denied)
  expect(read).not.toHaveBeenCalled()
  expect(mocks.created).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

it.each([
  { USER_POOL_ID: undefined }, { USER_POOL_ID: 'pool-malformado' },
  { TABLE_NAME: undefined }, { TABLE_NAME: ' tabla ajena ' },
])('deniega si falta configuración válida sin inicializar AWS %#', async changes => {
  await expect(createCognitoSignupLambda({ ...env, ...changes })(event)).rejects.toEqual(denied)
  expect(mocks.created).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('consulta solo la clave canónica y la tabla configurada con GetItem consistente', async () => {
  const lambda = createCognitoSignupLambda(env)
  mocks.send.mockResolvedValue({})
  await expect(lambda({ ...event, userPoolId: 'us-east-1_Ajeno' })).rejects.toEqual(denied)
  expect(mocks.created).not.toHaveBeenCalled()

  const submitted = { ...event, TableName: 'TablaAjena', Key: 'clave-no-confiable' }
  await expect(lambda(submitted)).resolves.toBe(submitted)
  expect(mocks.created).toHaveBeenCalledExactlyOnceWith({ maxAttempts: 1, ignoreConfiguredEndpointUrls: true })
  expect(mocks.send).toHaveBeenCalledTimes(1)
  const [command, options] = mocks.send.mock.calls[0]
  expect(command).toBeInstanceOf(GetItemCommand)
  expect(command.input).toEqual({
    TableName: table, Key: { pk: { S: cognitoSignupBlockKey(userPoolId, username) } },
    ConsistentRead: true, ProjectionExpression: 'pk',
  })
  expect(options.abortSignal.aborted).toBe(false)
})

it('deniega la presencia de cualquier fila o un error de lectura con un mensaje genérico', async () => {
  const read = vi.fn<CognitoSignupReader>()
    .mockResolvedValueOnce({ Item: { pk: { S: 'trabajo-ficticio' } } })
    .mockRejectedValueOnce(new Error('ARN ficticio de DynamoDB'))
  const lambda = createCognitoSignupLambda(env, read)
  await expect(lambda(event)).rejects.toEqual(denied)
  await expect(lambda(event)).rejects.toEqual(denied)
  expect(read).toHaveBeenCalledTimes(2)
  expect(mocks.created).not.toHaveBeenCalled()
})

it('aborta una lectura bloqueada antes del límite de invocación de Cognito', async () => {
  vi.useFakeTimers()
  const read = vi.fn<CognitoSignupReader>(() => new Promise(() => {}))
  const lambda = createCognitoSignupLambda(env, read)
  const checked = expect(lambda(event)).rejects.toEqual(denied)
  await vi.advanceTimersByTimeAsync(3_000)
  await checked
  expect(read).toHaveBeenCalledTimes(1)
  expect(read.mock.calls[0][1].aborted).toBe(true)
})
