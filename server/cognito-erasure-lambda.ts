import { nextPendingCognitoErasure } from './accounts/cognito-erasure'
import { createCognitoErasureAws } from './accounts/cognito-erasure-aws'
import { runCognitoErasure, type CognitoErasureOutcome, type CognitoErasureTransport } from './accounts/cognito-erasure-worker'
import type { Store } from './port'
import { dynamoStore } from './store'

type Context = { getRemainingTimeInMillis(): number }
type Outcome = { status: 'disabled' | 'deferred' | 'empty' | CognitoErasureOutcome['status'] }
type Dependencies = {
  createStore?: (tableName: string) => Store
  createTransport?: (settings: { userPoolId: string; region: string }) => CognitoErasureTransport
}

const operationMs = 15_000
const reserveMs = 5_000
const minimumMs = 2 * operationMs + reserveMs

function hasTime(context: Context, minimum: number) {
  try {
    const remaining = context.getRemainingTimeInMillis()
    return Number.isSafeInteger(remaining) && remaining >= minimum
  } catch {
    return false
  }
}

export function createCognitoErasureLambda(
  env: Record<string, string | undefined>,
  { createStore = dynamoStore, createTransport = createCognitoErasureAws }: Dependencies = {},
): (_event: unknown, context: Context) => Promise<Outcome> {
  const { COGNITO_ERASURE_WORKER, USER_POOL_ID, AWS_REGION, TABLE_NAME } = env
  if (COGNITO_ERASURE_WORKER !== 'enabled') return async () => ({ status: 'disabled' })
  if (!USER_POOL_ID || USER_POOL_ID.length > 55 || !/^[a-z0-9-]+_[A-Za-z0-9]+$/.test(USER_POOL_ID) ||
      !AWS_REGION || !/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/.test(AWS_REGION) ||
      !USER_POOL_ID.startsWith(AWS_REGION + '_') ||
      !TABLE_NAME || !/^[A-Za-z0-9_.-]{3,255}$/.test(TABLE_NAME)) {
    throw new Error('Falta la configuración válida del ejecutor de bajas de Cognito.')
  }
  const userPoolId = USER_POOL_ID
  const store = createStore(TABLE_NAME)
  const transport = createTransport({ userPoolId, region: AWS_REGION })

  return async (_event, context) => {
    if (!hasTime(context, minimumMs)) return { status: 'deferred' }
    try {
      const ref = await store.run(tx => nextPendingCognitoErasure(tx, userPoolId))
      if (!ref) return { status: 'empty' }
      if (!hasTime(context, minimumMs)) return { status: 'deferred' }
      const requireTime = (minimum: number) => {
        if (!hasTime(context, minimum)) throw new Error('No queda tiempo suficiente para la baja.')
      }
      return await runCognitoErasure(store, {
        lookup(poolId, username) {
          requireTime(minimumMs)
          return transport.lookup(poolId, username)
        },
        delete(poolId, username) {
          requireTime(operationMs + reserveMs)
          return transport.delete(poolId, username)
        },
      }, ref)
    } catch {
      return { status: 'needsReview' }
    }
  }
}

export const handler = createCognitoErasureLambda(process.env)
