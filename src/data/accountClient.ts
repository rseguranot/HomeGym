import type { AccountCommand, AccountResult } from '../contracts/accounts'
import { AccountRejection } from '../contracts/accounts'
import type { UserManager } from 'oidc-client-ts'

export const laboratory = import.meta.env.MODE === 'lab'
const endpoint = laboratory ? '/account' : import.meta.env.VITE_ACCOUNT_API
const sessionKey = 'hg-lab-token'
const inviteKey = 'hg-invite'
const returnTo = location.origin + '/'
let oidc: UserManager | undefined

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
  return { domain, authority, client_id }
}
async function manager() {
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
  if (!user || user.expired) {
    await auth.removeUser()
    return null
  }
  return user.id_token
}
// Los tokens viven en la pestaña. Al volver del segundo plano el reloj puede haber avanzado.
export function watchExpiry(onExpired: () => void) {
  if (laboratory) return () => {}
  let stopped = false
  let timer: number | undefined
  const check = async () => {
    const auth = await manager()
    const current = await auth.getUser()
    if (stopped) return
    window.clearTimeout(timer)
    const until = 1000 * Math.min(current?.expires_at ?? 0, current?.profile.exp ?? 0)
    const delay = until - Date.now()
    if (delay > 0) {
      timer = window.setTimeout(refresh, Math.min(delay, 2_147_483_647))
    } else {
      onExpired()
      await auth.removeUser()
    }
  }
  function refresh() {
    void check().catch(() => {
      if (!stopped) onExpired()
    })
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
    await auth.removeUser()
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
  const token = await key()
  if (!token) throw new Expired('Sesión vencida. Vuelve a entrar.')
  const response = await fetch(endpoint, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(cmd),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  })
  if (response.status === 401) {
    if (laboratory) sessionStorage.removeItem(sessionKey)
    else await (await manager()).removeUser()
    throw new Expired('Vuelve a iniciar sesión.')
  }
  const data = await response.json()
  if (!response.ok)
    throw new AccountRejection(
      response.status,
      data.error || 'No se pudo guardar. Revisa la conexión.',
    )
  if (cmd.type === 'acceptInvite' || cmd.type === 'delete') sessionStorage.removeItem(inviteKey)
  return data
}
// En producción el coach de prueba no tiene ruta ni credenciales.
export async function sendLabCoach(
  command: import('../contracts/coach').CoachCommand,
  signal: AbortSignal,
): Promise<import('../contracts/coach').CoachResult> {
  if (!laboratory) throw new Error('Solo en el laboratorio.')
  const token = await key()
  if (!token) throw new Expired('Vuelve a entrar.')
  const response = await fetch('/coach', {
    method: 'POST',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(command),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  })
  if (response.status === 401) throw new Expired('Vuelve a entrar.')
  const data = await response.json()
  if (!response.ok)
    throw new AccountRejection(response.status, data.error || 'No se pudo consultar al coach.')
  return data
}

export async function restoreAccount() {
  if (!laboratory) {
    const params = new URLSearchParams(location.search)
    if (params.has('code') || params.has('error')) {
      const url = location.href
      history.replaceState(null, '', location.pathname)
      try {
        await (await manager()).signinRedirectCallback(url)
      } catch {
        throw new Error('No se completó el acceso con Google. Inténtalo otra vez.')
      }
    }
  }
  return (await key()) ? (await sendCommand({ type: 'view' })).view : null
}
