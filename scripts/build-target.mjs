const pilotRules = {
  VITE_ACCOUNT_API: isHttps,
  VITE_COGNITO_DOMAIN: (value) => /^https:\/\/[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com$/.test(value),
  VITE_COGNITO_ISSUER: (value) => /^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/[a-z0-9-]+_\w+$/.test(value),
  VITE_COGNITO_CLIENT_ID: () => true,
}

/** @param {string} value */
function isHttps(value) {
  try {
    return new URL(value).protocol === 'https:'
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
    if (!valid(value)) throw new Error('Valor inválido para ' + name + '.')
    selected[name] = value
  }
  const photos = environment.VITE_PROGRESS_PHOTOS
  if (photos === 'enabled') selected.VITE_PROGRESS_PHOTOS = photos
  else if (photos && photos !== 'disabled') throw new Error('Valor inválido para VITE_PROGRESS_PHOTOS.')
  return selected
}
