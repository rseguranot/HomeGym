const cognitoDomain = /^https:\/\/[a-z0-9-]+\.auth\.([a-z0-9-]+)\.amazoncognito\.com$/
const cognitoIssuer = /^https:\/\/cognito-idp\.([a-z0-9-]+)\.amazonaws\.com\/\1_[a-zA-Z0-9]+$/

const pilotRules = {
  VITE_ACCOUNT_API: isAccountEndpoint,
  VITE_COGNITO_DOMAIN: (value) => cognitoDomain.test(value),
  VITE_COGNITO_ISSUER: (value) => cognitoIssuer.test(value),
  VITE_COGNITO_CLIENT_ID: (value) => /^[\w+]{1,128}$/.test(value),
}

/** @param {string} value */
function isAccountEndpoint(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && value === url.origin + '/account'
  } catch {
    return false
  }
}

/**
 * Selecciona las variables públicas que se pueden inyectar en este destino.
 * Los valores llegan del llamador y se conservan tal como fueron configurados.
 * @param {string} target
 * @param {Readonly<Record<string, string | undefined>>} environment
 * @returns {Record<string, string>}
 */
export function buildEnvironment(target, environment = {}) {
  if (target === 'lab') return {}
  if (target === 'demo') {
    const update = environment.VITE_ANDROID_UPDATE_URL
    return typeof update === 'string' ? { VITE_ANDROID_UPDATE_URL: update } : {}
  }
  if (target !== 'pilot') throw new Error('Destino de compilación inválido. Usa demo, lab o pilot.')

  /** @type {Record<string, string>} */
  const selected = {}
  for (const [name, valid] of Object.entries(pilotRules)) {
    const value = environment[name]
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('Falta la variable requerida ' + name + '.')
    }
    if (value !== value.trim() || !valid(value)) throw new Error('Valor inválido para ' + name + '.')
    selected[name] = value
  }
  if (cognitoDomain.exec(selected.VITE_COGNITO_DOMAIN)?.[1] !== cognitoIssuer.exec(selected.VITE_COGNITO_ISSUER)?.[1])
    throw new Error('VITE_COGNITO_DOMAIN y VITE_COGNITO_ISSUER deben usar la misma región.')
  const photos = environment.VITE_PROGRESS_PHOTOS
  if (photos === 'enabled') selected.VITE_PROGRESS_PHOTOS = photos
  else if (photos && photos !== 'disabled') throw new Error('Valor inválido para VITE_PROGRESS_PHOTOS.')
  return selected
}
