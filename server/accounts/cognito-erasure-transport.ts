import { canonicalCognitoUsername } from './cognito-erasure'
import type { CognitoErasureTransport } from './cognito-erasure-worker'

type CognitoAdminUser = { UserPoolId: string; Username: string }
type CognitoUserNotFound = abstract new (...args: never[]) => Error

export interface CognitoErasureClient {
  /** Límite configurado en el cliente que realiza las llamadas, incluido el primer envío. */
  readonly maxAttempts: 1
  adminGetUser(input: CognitoAdminUser): Promise<unknown>
  adminDeleteUser(input: CognitoAdminUser): Promise<unknown>
}

export interface CognitoErasureTransportOptions {
  userPoolId: string
  client: CognitoErasureClient
  /** Clase nativa de la misma instancia del SDK que ejecuta las llamadas. */
  userNotFoundException: CognitoUserNotFound
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const unconfirmed = () => new Error('No se pudo confirmar la operación de identidad.')

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function metadata(value: unknown) {
  return record(value) && record(value.$metadata) ? value.$metadata : undefined
}

function verifiedSub(value: unknown, canonicalUsername: string) {
  if (!record(value) || typeof value.Username !== 'string' ||
      canonicalCognitoUsername(value.Username) !== canonicalUsername || !Array.isArray(value.UserAttributes)) {
    throw unconfirmed()
  }
  const subs = value.UserAttributes.filter(attribute => record(attribute) && attribute.Name === 'sub')
  const sub = subs[0]?.Value
  if (subs.length !== 1 || typeof sub !== 'string' || !uuid.test(sub)) throw unconfirmed()
  return sub.toLowerCase()
}

export function createCognitoErasureTransport({
  userPoolId, client, userNotFoundException,
}: CognitoErasureTransportOptions): CognitoErasureTransport {
  if (typeof userPoolId !== 'string' || userPoolId.length > 55 || !/^[a-z0-9-]+_[A-Za-z0-9]+$/.test(userPoolId) ||
      client?.maxAttempts !== 1 || typeof client.adminGetUser !== 'function' ||
      typeof client.adminDeleteUser !== 'function' || typeof userNotFoundException !== 'function' ||
      !(userNotFoundException.prototype instanceof Error)) throw unconfirmed()

  function target(poolId: string, username: string) {
    if (poolId !== userPoolId || client.maxAttempts !== 1) throw unconfirmed()
    const canonical = canonicalCognitoUsername(username)
    return { canonical, input: { UserPoolId: userPoolId, Username: username } }
  }

  function userAbsent(error: unknown) {
    return error instanceof userNotFoundException && error.name === 'UserNotFoundException'
  }

  return {
    async lookup(poolId, username) {
      const { input, canonical } = target(poolId, username)
      try {
        const response = await client.adminGetUser(input)
        return { kind: 'found', sub: verifiedSub(response, canonical) }
      } catch (error) {
        if (userAbsent(error)) return { kind: 'absent' }
        throw unconfirmed()
      }
    },

    async delete(poolId, username) {
      const { input } = target(poolId, username)
      let response: unknown
      try {
        response = await client.adminDeleteUser(input)
      } catch (error) {
        if (userAbsent(error) && metadata(error)?.attempts === 1) return 'absent'
        throw unconfirmed()
      }
      const confirmation = metadata(response)
      if (confirmation?.httpStatusCode !== 200 || confirmation.attempts !== 1) throw unconfirmed()
      return 'deleted'
    },
  }
}
