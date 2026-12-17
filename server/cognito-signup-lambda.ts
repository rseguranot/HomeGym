import { DynamoDBClient, GetItemCommand, type GetItemCommandOutput } from '@aws-sdk/client-dynamodb'
import { cognitoSignupBlockKey } from './accounts/cognito-erasure'
import { createCognitoSignupGuard } from './accounts/cognito-signup-guard'

type Environment = Readonly<Record<string, string | undefined>>
export type CognitoSignupReader = (
  command: GetItemCommand, signal: AbortSignal,
) => Promise<Pick<GetItemCommandOutput, 'Item'>>

// Cognito reserva cinco segundos para toda la invocación síncrona.
const readTimeoutMs = 3_000
const unavailable = () => new Error('No se pudo autorizar el alta de Cognito.')

async function rejectSignup(): Promise<never> {
  throw unavailable()
}

async function readBeforeTimeout(read: CognitoSignupReader, command: GetItemCommand) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(unavailable())
    }, readTimeoutMs)
  })
  try {
    return await Promise.race([read(command, controller.signal), timeout])
  } finally {
    clearTimeout(timer)
  }
}

export function createCognitoSignupLambda(env: Environment, reader?: CognitoSignupReader) {
  const { COGNITO_SIGNUP_GUARD, USER_POOL_ID, TABLE_NAME } = env
  if (COGNITO_SIGNUP_GUARD !== 'enabled' || !USER_POOL_ID || !TABLE_NAME || !/^[A-Za-z0-9_.-]{3,255}$/.test(TABLE_NAME)) {
    return rejectSignup
  }

  let client: DynamoDBClient | undefined
  const read: CognitoSignupReader = reader ?? ((command, abortSignal) => {
    client ??= new DynamoDBClient({ maxAttempts: 1, ignoreConfiguredEndpointUrls: true })
    return client.send(command, { abortSignal })
  })
  try {
    return createCognitoSignupGuard({
      userPoolId: USER_POOL_ID,
      async isBlocked(poolId, username) {
        const result = await readBeforeTimeout(read, new GetItemCommand({
          TableName: TABLE_NAME,
          Key: { pk: { S: cognitoSignupBlockKey(poolId, username) } },
          ConsistentRead: true,
          ProjectionExpression: 'pk',
        }))
        return result.Item !== undefined
      },
    })
  } catch {
    return rejectSignup
  }
}

export const handler = createCognitoSignupLambda(process.env)
