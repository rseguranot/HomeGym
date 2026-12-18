import type { AccountCommand, AccountResult } from '../contracts/accounts'
import { AccountRejection } from '../contracts/accounts'
import { readAndroidDownload } from '../contracts/android-download'
import { parsePhotoExportResponse, parsePhotoResponse, type PhotoCommand, type PhotoExportCommand,
  type PhotoExportResponses, type PhotoResponses } from '../progress/photos'
import type { Scope } from '../progress/types'
import type { UserManager } from 'oidc-client-ts'

export const laboratory = import.meta.env.MODE === 'lab'
const endpoint = laboratory ? '/account' : import.meta.env.VITE_ACCOUNT_API
const sessionKey = 'hg-lab-token'
const inviteKey = 'hg-invite'
const returnTo = location.origin + '/'
let oidc: UserManager | undefined
const denials = new EventTarget()
let credentialQueue: Promise<void> = Promise.resolve()

export function watchAccountDenial(listener: () => void): () => void {
  const notify = () => listener()
  denials.addEventListener('denied', notify)
  return () => denials.removeEventListener('denied', notify)
}

// El retorno de Google y las limpiezas comparten el mismo almacenamiento de esta pestaña.
function withCredential<T>(operation: () => Promise<T>): Promise<T> {
  const result = credentialQueue.then(operation)
  credentialQueue = result.then(() => {}, () => {})
  return result
}

function config() {
  const domain = import.meta.env.VITE_COGNITO_DOMAIN
  const authority = import.meta.env.VITE_COGNITO_ISSUER
  const client_id = import.meta.env.VITE_COGNITO_CLIENT_ID
  if (
    !domain ||
    !authority ||
    !client_id ||
    !endpoint ||
    location.protocol !== 'https:' ||
    ![domain, authority, endpoint].every((url) => new URL(url).protocol === 'https:') ||
    !/^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/[a-z0-9-]+_\w+$/.test(authority) ||
    !/^https:\/\/[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com$/.test(domain)
  )
    throw new Error('El acceso con Google aún no está configurado.')
  return { domain, authority, client_id, endpoint }
}
async function manager() {
  if (import.meta.env.MODE === 'lab') throw new Error('Google está disponible en el piloto privado.')
  if (oidc) return oidc
  const { domain, authority, client_id } = config()
  const { UserManager, WebStorageStateStore } = await import('oidc-client-ts')
  oidc = new UserManager({
    authority,
    client_id,
    redirect_uri: returnTo,
    response_type: 'code',
    scope: 'openid email profile',
    automaticSilentRenew: false,
    loadUserInfo: false,
    disablePKCE: false,
    monitorSession: false,
    userStore: new WebStorageStateStore({ store: sessionStorage }),
    stateStore: new WebStorageStateStore({ store: sessionStorage }),
    metadata: {
      issuer: authority,
      authorization_endpoint: domain + '/oauth2/authorize',
      token_endpoint: domain + '/oauth2/token',
      jwks_uri: authority + '/.well-known/jwks.json',
    },
  })
  return oidc
}

export function invitationToken() {
  const token = new URLSearchParams(location.hash.slice(1)).get('invite')
  if (token !== null) {
    history.replaceState(null, '', location.pathname + location.search)
    sessionStorage.removeItem(inviteKey)
    if (/^[a-zA-Z0-9_-]{32,128}$/.test(token)) sessionStorage.setItem(inviteKey, token)
  }
  return sessionStorage.getItem(inviteKey) ?? undefined
}
export async function login(profile?: string) {
  if (laboratory) {
    const response = await fetch('/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sub: profile }),
    })
    if (!response.ok) throw new Error('Elige un perfil ficticio.')
    sessionStorage.setItem(sessionKey, (await response.json()).key)
  } else {
    const auth = await manager()
    await auth.clearStaleState()
    await auth.signinRedirect({
      extraQueryParams: { identity_provider: 'Google', prompt: 'select_account' },
    })
  }
}
async function key() {
  if (laboratory) return sessionStorage.getItem(sessionKey)
  const auth = await manager()
  const user = await auth.getUser()
  return user && !user.expired ? user.id_token : null
}

function changedSession(): never {
  throw new DOMException('Cambió la sesión.', 'AbortError')
}

async function handleAccessRejection(token: string, signal: AbortSignal, status: 401 | 403, notify: boolean) {
  signal.throwIfAborted()
  if (laboratory) {
    if (sessionStorage.getItem(sessionKey) !== token) changedSession()
    if (status === 401) {
      sessionStorage.removeItem(sessionKey)
      if (notify) denials.dispatchEvent(new Event('denied'))
      throw new Expired('Vuelve a iniciar sesión.')
    }
    if (notify) denials.dispatchEvent(new Event('denied'))
    return
  }
  await withCredential(async () => {
    signal.throwIfAborted()
    const auth = await manager()
    const user = await auth.getUser()
    signal.throwIfAborted()
    if (user?.id_token !== token || (status === 403 && user.expired)) changedSession()
    if (status === 401) {
      await auth.removeUser()
      const replacement = await auth.getUser()
      signal.throwIfAborted()
      if (replacement) changedSession()
      if (notify) denials.dispatchEvent(new Event('denied'))
      throw new Expired('Vuelve a iniciar sesión.')
    }
    if (notify) denials.dispatchEvent(new Event('denied'))
  })
}

async function clearInvitation(token: string, invite: string | null, signal: AbortSignal) {
  const clear = () => {
    if (!signal.aborted && sessionStorage.getItem(inviteKey) === invite) sessionStorage.removeItem(inviteKey)
  }
  if (laboratory) {
    if (sessionStorage.getItem(sessionKey) === token) clear()
    return
  }
  await withCredential(async () => {
    const user = await (await manager()).getUser()
    if (user?.id_token === token && !user.expired) clear()
  })
}

function requestSignal(signal?: AbortSignal, timeoutMs = 15000): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function responseData(
  response: Response, token: string, signal: AbortSignal, notify: boolean, fallback: string,
) {
  if (response.status === 401) await handleAccessRejection(token, signal, 401, notify)
  const data = await response.json().catch(error => {
    if (response.status !== 403) throw error
    return null
  })
  if (response.status === 403) await handleAccessRejection(token, signal, 403, notify)
  if (!response.ok) {
    const code = response.status === 409 && data?.code === 'workout-closure-conflict' ? data.code : undefined
    throw new AccountRejection(response.status, data?.error || fallback, code)
  }
  return data
}
// Los tokens viven en la pestaña. Al volver del segundo plano el reloj puede haber avanzado.
export function watchExpiry(onExpired: () => void) {
  if (laboratory) return () => {}
  let stopped = false
  let timer: number | undefined
  const check = () => withCredential(async () => {
    if (stopped) return
    const auth = await manager()
    const current = await auth.getUser()
    if (stopped) return
    window.clearTimeout(timer)
    const until = 1000 * Math.min(current?.expires_at ?? 0, current?.profile.exp ?? 0)
    const delay = until - Date.now()
    if (delay > 0) {
      timer = window.setTimeout(refresh, Math.min(delay, 2_147_483_647))
    } else {
      if (current) await auth.removeUser()
      if (!(await auth.getUser()) && !stopped) {
        stopped = true
        onExpired()
      }
    }
  })
  function refresh() {
    // Un fallo de almacenamiento se puede volver a comprobar al regresar a la pestaña.
    void check().catch(() => {})
  }
  window.addEventListener('pageshow', refresh)
  document.addEventListener('visibilitychange', refresh)
  refresh()
  return () => {
    stopped = true
    window.clearTimeout(timer)
    window.removeEventListener('pageshow', refresh)
    document.removeEventListener('visibilitychange', refresh)
  }
}
export async function signOut() {
  if (laboratory) {
    const token = sessionStorage.getItem(sessionKey)
    sessionStorage.removeItem(sessionKey)
    if (token)
      await fetch('/logout', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token },
      }).catch(() => {})
  } else {
    const auth = await manager()
    await withCredential(() => auth.removeUser())
    const { domain, client_id } = config()
    const params = new URLSearchParams({ client_id, logout_uri: returnTo })
    location.assign(domain + '/logout?' + params)
  }
}
export class Expired extends Error {}
export async function sendCommand(
  cmd: AccountCommand,
  signal?: AbortSignal,
): Promise<AccountResult> {
  const request = requestSignal(signal)
  request.throwIfAborted()
  const token = await key()
  request.throwIfAborted()
  if (!token) throw new Expired('Sesión vencida. Vuelve a entrar.')
  const clearsInvitation = cmd.type === 'acceptInvite' || cmd.type === 'delete'
  const invite = clearsInvitation ? sessionStorage.getItem(inviteKey) : null
  const response = await fetch(endpoint, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(cmd),
    signal: request,
  })
  const data = await responseData(response, token, request, cmd.type !== 'view',
    'No se pudo guardar. Revisa la conexión.')
  if (clearsInvitation && invite !== null) {
    // La limpieza local no debe perder un recibo que el servidor ya confirmó.
    await clearInvitation(token, invite, request).catch(() => {})
  }
  return data
}
export async function requestAndroidDownload(signal: AbortSignal) {
  if (import.meta.env.MODE !== 'pilot') throw new Error('La descarga está disponible en el piloto familiar.')
  const request = requestSignal(signal)
  const token = await key()
  request.throwIfAborted()
  if (!token) throw new Expired('Vuelve a iniciar sesión.')
  const url = new URL(config().endpoint)
  if (url.username || url.password || url.search || url.hash)
    throw new Error('La dirección de descarga del piloto no es válida.')
  url.pathname = url.pathname.replace(/\/$/, '') + '/android-download'
  const response = await fetch(url, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token },
    body: '{}',
    signal: request,
  })
  if (response.status === 404) throw new Error('Todavía no hay una APK familiar disponible.')
  const data = await responseData(response, token, request, true, 'No se pudo preparar la descarga.')
  request.throwIfAborted()
  if (await key() !== token) changedSession()
  request.throwIfAborted()
  return readAndroidDownload(data)
}

async function photoSession(command: PhotoCommand | PhotoExportCommand, signal?: AbortSignal) {
  if (import.meta.env.MODE !== 'pilot') throw new Error('Las fotos de Progreso están disponibles en el piloto familiar.')
  const request = requestSignal(signal, 32000)
  request.throwIfAborted()
  const token = await key()
  request.throwIfAborted()
  if (!token) throw new Expired('Vuelve a iniciar sesión.')
  const url = new URL(config().endpoint)
  if (url.username || url.password || url.search || url.hash || !/\/account\/?$/.test(url.pathname)) {
    throw new Error('La dirección de fotos del piloto no es válida.')
  }
  url.pathname = url.pathname.replace(/\/$/, '') + '/progress-photos'
  const response = await fetch(url, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(command),
    signal: request,
  })
  const data = await responseData(response, token, request, true, 'No se pudo consultar las fotos de Progreso.')
  request.throwIfAborted()
  if (await key() !== token) changedSession()
  return { data, request, token }
}

export async function requestProgressPhoto<C extends PhotoCommand>(command: C, owner: Scope,
  signal?: AbortSignal): Promise<PhotoResponses[C['type']]> {
  const { data, request } = await photoSession(command, signal)
  return parsePhotoResponse(command, data, owner, request)
}

export async function requestPhotoExport<C extends PhotoExportCommand>(command: C,
  signal?: AbortSignal): Promise<PhotoExportResponses[C['type']]> {
  const { data, request, token } = await photoSession(command, signal)
  const result = parsePhotoExportResponse(command, data, request)
  if (await key() !== token) changedSession()
  request.throwIfAborted()
  return result
}

// En producción el coach de prueba no tiene ruta ni credenciales.
export async function sendLabCoach(
  command: import('../contracts/coach').CoachCommand,
  signal: AbortSignal,
): Promise<import('../contracts/coach').CoachResult> {
  if (!laboratory) throw new Error('Solo en el laboratorio.')
  const request = requestSignal(signal)
  request.throwIfAborted()
  const token = await key()
  request.throwIfAborted()
  if (!token) throw new Expired('Vuelve a entrar.')
  const response = await fetch('/coach', {
    method: 'POST',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(command),
    signal: request,
  })
  return responseData(response, token, request, true, 'No se pudo consultar al coach.')
}

export async function restoreAccount() {
  if (!laboratory) {
    const params = new URLSearchParams(location.search)
    if (params.has('code') || params.has('error')) {
      const url = location.href
      history.replaceState(null, '', location.pathname)
      try {
        await withCredential(async () => (await manager()).signinRedirectCallback(url))
      } catch {
        throw new Error('No se completó el acceso con Google. Inténtalo otra vez.')
      }
    }
  }
  return (await key()) ? (await sendCommand({ type: 'view' })).view : null
}
