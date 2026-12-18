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
}
