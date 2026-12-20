// Compartida por el filtro de CloudFront y el publicador del piloto.
export const pilotStaticPath = /^\/(?:index\.html|hg\.svg|manifest\.webmanifest|assets\/[\w-]+\.(?:js|css|woff2?)|media\/(?:icon-(?:192|512)\.png|(?:plato-\d+|q-(?:zonas|objetos|frutas|viveres|otros)-\d{1,2}|desayunos|progreso-ejemplo|(?:leo|sofia)-hg|(?:plancha|sentadilla|hombros)-(?:leo|sofia)|sentadilla-secuencia-(?:leo|sofia)-[0-2])\.webp))$/

export const pilotAndroidUpdatePath = '/updates/android.json'
export const androidAppOrigin = 'https://localhost'

/** @param {unknown} value */
export function readPilotAndroidManifest(value) {
  const invalid = new Error('El anuncio de Android debe contener solo versión, URL raíz del piloto y SHA-256.')
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3) throw invalid
  const { version, url, sha256 } = /** @type {Record<string, unknown>} */ (value)
  if (typeof version !== 'string' || version.length > 32 || version !== version.trim() ||
      !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
      typeof sha256 !== 'string' || sha256.length !== 64 || !/^[a-f0-9]{64}$/i.test(sha256) ||
      typeof url !== 'string' || !/^https:\/\/[a-z0-9]+\.cloudfront\.net\/$/.test(url) || new URL(url).href !== url) throw invalid
  return { version, url, sha256: sha256.toLowerCase() }
}
