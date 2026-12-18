import { buildEnvironment } from './build-target.mjs'

const frontendOutputs = {
  VITE_ACCOUNT_API: 'AccountEndpoint',
  VITE_COGNITO_DOMAIN: 'CognitoDomain',
  VITE_COGNITO_ISSUER: 'CognitoIssuer',
  VITE_COGNITO_CLIENT_ID: 'ClientId',
}
const requiredOutputs = new Set([
  ...Object.values(frontendOutputs), 'AppOriginUrl', 'UserPoolId', 'RedirectUri', 'GoogleCallback',
])

/** @param {string} value @param {string} name */
function origin(value, name) {
  const invalid = new Error(name + ' debe ser un origen HTTPS exacto.')
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && value === url.origin) return url.origin
  } catch {
    throw invalid
  }
  throw invalid
}

/**
 * Comprueba el ambiente de Vite con una exportación de Stacks[0].Outputs.
 * @param {{ rows: unknown; environment: Readonly<Record<string, string | undefined>>;
 *   pilotOrigin: string; demoOrigin: string }} settings
 */
export function verifyPilotOutputs({ rows, environment, pilotOrigin, demoOrigin }) {
  const pilot = origin(pilotOrigin, 'El origen previsto del piloto')
  const demo = origin(demoOrigin, 'El origen público de la demo')
  if (pilot === demo) throw new Error('El piloto requiere un origen distinto de la demo pública.')
  if (!Array.isArray(rows)) throw new Error('Se esperaba la lista de salidas de HomeGymAccounts.')
  /** @type {Map<string, string>} */
  const outputs = new Map()
  for (const row of rows) {
    const name = row?.OutputKey
    if (!requiredOutputs.has(name)) continue
    if (typeof row.OutputValue !== 'string' || !row.OutputValue || outputs.has(name)) {
      throw new Error('Salida inválida o repetida de HomeGymAccounts: ' + name + '.')
    }
    outputs.set(name, row.OutputValue)
  }
  for (const name of requiredOutputs) {
    if (!outputs.has(name)) throw new Error('Falta la salida ' + name + ' de HomeGymAccounts.')
  }

  const selected = buildEnvironment('pilot', environment)
  for (const [variable, name] of Object.entries(frontendOutputs)) {
    if (selected[variable] !== outputs.get(name)) throw new Error(variable + ' difiere de ' + name + '.')
  }
  if (outputs.get('AppOriginUrl') !== pilot || outputs.get('RedirectUri') !== pilot + '/') {
    throw new Error('AppOriginUrl y RedirectUri deben corresponder al origen previsto del piloto.')
  }
  if (outputs.get('GoogleCallback') !== selected.VITE_COGNITO_DOMAIN + '/oauth2/idpresponse') {
    throw new Error('GoogleCallback difiere del retorno de Google al dominio de Cognito.')
  }
  const issuer = new URL(selected.VITE_COGNITO_ISSUER)
  if (issuer.pathname !== '/' + outputs.get('UserPoolId')) {
    throw new Error('CognitoIssuer difiere de UserPoolId.')
  }
  const region = issuer.hostname.split('.')[1]
  const gateway = /^https:\/\/[a-z0-9]+\.execute-api\.([a-z0-9-]+)\.amazonaws\.com\/account$/
  if (gateway.exec(selected.VITE_ACCOUNT_API)?.[1] !== region) {
    throw new Error('AccountEndpoint debe usar API Gateway en la misma región que Cognito.')
  }
  return selected
}

/** @param {Response} response @param {string} name */
function headerTokens(response, name) {
  return new Set((response.headers.get(name) ?? '').toLowerCase().split(',').map(value => value.trim()).filter(Boolean))
}

/**
 * Inspección previa sin sesión. Solo consulta los dos destinos que ya cotejó la configuración local.
 * @param {Parameters<typeof verifyPilotOutputs>[0]} settings
 * @param {typeof fetch} [request]
 */
export async function verifyPilotLive(settings, request = fetch) {
  const selected = verifyPilotOutputs(settings)
  const { pilotOrigin, demoOrigin } = settings
  const endpoint = selected.VITE_ACCOUNT_API
  const issuer = selected.VITE_COGNITO_ISSUER
  const domain = selected.VITE_COGNITO_DOMAIN
  const discovery = issuer + '/.well-known/openid-configuration'

  /** @param {string} url @param {RequestInit} init @param {string} label */
  async function send(url, init, label) {
    const response = await request(url, {
      ...init, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8_000),
    }).catch(() => { throw new Error(label + ' no respondió directamente dentro del plazo.') })
    if (response.redirected || (response.status >= 300 && response.status < 400)) {
      throw new Error(label + ' devolvió una redirección inesperada.')
    }
    return response
  }

  /** @param {string} source */
  async function preflight(source) {
    const response = await send(endpoint, { method: 'OPTIONS', headers: {
      origin: source, 'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type',
    } }, 'La consulta CORS previa')
    await response.body?.cancel().catch(() => {})
    const allowedOrigin = response.headers.get('access-control-allow-origin')
    if (source === demoOrigin) {
      if (allowedOrigin !== null || (!response.ok && ![403, 404].includes(response.status))) {
        throw new Error('La consulta CORS desde la demo devolvió un origen o un estado inesperado.')
      }
      return
    }
    const methods = headerTokens(response, 'access-control-allow-methods')
    const headers = headerTokens(response, 'access-control-allow-headers')
    if (!response.ok || allowedOrigin !== pilotOrigin || methods.size !== 1 || !methods.has('post') ||
        headers.size !== 2 || !headers.has('authorization') || !headers.has('content-type') ||
        ![null, 'false'].includes(response.headers.get('access-control-allow-credentials'))) {
      throw new Error('La consulta CORS del piloto difiere del contrato de acceso.')
    }
  }

  /** @param {string} source */
  async function guestView(source) {
    const response = await send(endpoint, { method: 'POST', headers: {
      origin: source, 'content-type': 'application/json',
    }, body: JSON.stringify({ type: 'view' }) }, 'La consulta de cuenta sin sesión')
    await response.body?.cancel().catch(() => {})
    const allowed = source === pilotOrigin
    const origin = allowed ? pilotOrigin : null
    if (response.status !== (allowed ? 401 : 403) || response.headers.get('access-control-allow-origin') !== origin ||
        ![null, 'false'].includes(response.headers.get('access-control-allow-credentials')) ||
        !headerTokens(response, 'cache-control').has('no-store') ||
        response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
      throw new Error(allowed ? 'La API no rechazó la consulta sin sesión según el contrato.'
        : 'La API no rechazó la consulta desde la demo según el contrato.')
    }
  }

  async function cognito() {
    const response = await send(discovery, { method: 'GET', headers: { accept: 'application/json' } }, 'Cognito')
    const metadata = response.ok ? await response.json().catch(() => null) : null
    if (metadata?.issuer !== issuer || metadata?.jwks_uri !== issuer + '/.well-known/jwks.json' ||
        metadata?.authorization_endpoint !== domain + '/oauth2/authorize' || metadata?.token_endpoint !== domain + '/oauth2/token') {
      throw new Error('Los metadatos públicos de Cognito difieren del emisor o del dominio previsto.')
    }
  }

  await Promise.all([cognito(), preflight(pilotOrigin), preflight(demoOrigin), guestView(pilotOrigin), guestView(demoOrigin)])
}
