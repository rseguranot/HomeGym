import type { Identity, AccountCommand, AccountResult } from '../src/contracts/accounts'
import type { AndroidDownload } from '../src/contracts/android-download'
import { PlannerError } from '../src/domain/questionnaire'
import { Denied, type Store, type Tx, type Access } from './port'
import { parseCommand } from './commands'
import {
  isCognitoSignupBlocked, isCognitoSubRevoked, stageCognitoErasure, type CognitoErasureIdentity,
} from './accounts/cognito-erasure'

export type Execute = (tx: Tx, access: Access, cmd: AccountCommand) => Promise<AccountResult>
type AuthenticatedIdentity = Identity & { cognito?: CognitoErasureIdentity }
export interface AuthenticatedSettings {
  store: Store
  ownerSub: string
  allowTeens: boolean
  origin: string
  authenticate: (token: string) => Promise<AuthenticatedIdentity>
}

export interface ApiSettings extends AuthenticatedSettings {
  execute: Execute
  allowCrossAccountRecovery?: boolean
  cognitoErasurePoolId?: string
  androidDownloadAvailable?: (tx: Tx, access: Access) => Promise<boolean>
}
export type RequestData = { method: string; headers: Record<string, string | undefined>; body: string }
export const headers = {
  'cache-control': 'no-store, private',
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
}
function result(statusCode: number, data: unknown) {
  return { statusCode, headers, body: JSON.stringify(data) }
}
export function authenticated({ origin, ownerSub, authenticate, allowTeens }: AuthenticatedSettings,
  run: (access: Access & { identity: AuthenticatedIdentity }, body: string) => Promise<unknown>) {
  return async (r: RequestData) => {
    try {
      if (!origin || !ownerSub) throw new Denied('El acceso aún no está configurado.', 503)
      if (r.method !== 'POST') throw new Denied('Método incorrecto.', 405)
      if (r.headers.origin !== origin) throw new Denied('Origen no autorizado.')
      if (r.headers['content-type']?.split(';')[0]?.trim() !== 'application/json')
        throw new Denied('Se requiere JSON.', 415)
      const match = /^Bearer ([^\s]{1,8192})$/.exec(r.headers.authorization ?? '')
      if (!match) throw new Denied('Inicia sesión.', 401)
      const identity = await authenticate(match[1]).catch(() => {
        throw new Denied('Vuelve a entrar con tu cuenta de Google.', 401)
      })
      const data = await run({ identity, ownerSub, now: Date.now(), allowTeens }, r.body)
      return result(200, data)
    } catch (e) {
      if (e instanceof Denied) return result(e.status, { error: e.message, ...(e.code && { code: e.code }) })
      if (e instanceof PlannerError) return result(400, { error: e.message })
      return result(503, {
        error: 'No pudimos completar la operación. Actualiza antes de volver a intentar.',
      })
    }
  }
}

export function createApi(settings: ApiSettings) {
  const { cognitoErasurePoolId: poolId, allowCrossAccountRecovery } = settings
  if (poolId && allowCrossAccountRecovery === true) {
    throw new Error('La transferencia requiere validar la baja de la identidad anterior.')
  }
  return authenticated(settings, (access, body) => {
    const command = parseCommand(body)
    const cognito = poolId ? access.identity.cognito : undefined
    if (poolId && (cognito?.poolId !== poolId || cognito.sub !== access.identity.sub)) {
      throw new Denied('Vuelve a entrar con tu cuenta de Google.', 401)
    }
    return settings.store.run(async tx => {
      if (cognito) {
        if (await isCognitoSubRevoked(tx, cognito.poolId, cognito.sub)) {
          throw new Denied('Esta sesión terminó. Vuelve a entrar con tu cuenta de Google.', 401)
        }
        if (command.type === 'acceptInvite' && await isCognitoSignupBlocked(tx, cognito.poolId, cognito.username)) {
          throw new Denied('La baja anterior todavía está en curso.', 409)
        }
      }
      const response = await settings.execute(tx, {
        ...access, allowCrossAccountRecovery: allowCrossAccountRecovery === true,
      }, command)
      if (cognito && command.type === 'delete' && response.deletedProfileId) {
        await stageCognitoErasure(tx, cognito, access.now)
      }
      if (response.view.status === 'active' && await settings.androidDownloadAvailable?.(tx, access)) {
        return { ...response, view: { ...response.view, androidDownloadAvailable: true } }
      }
      return response
    })
  })
}

export function createAndroidDownloadApi(
  settings: AuthenticatedSettings,
  issue?: (store: Store, access: Access) => Promise<AndroidDownload>,
) {
  return authenticated(settings, async (access, body) => {
    if (!issue) throw new Denied('La descarga de Android no está habilitada.')
    if (body.length > 64 || !/^\s*\{\s*\}\s*$/.test(body))
      throw new Denied('La solicitud de descarga no admite datos adicionales.', 400)
    return issue(settings.store, access)
  })
}
