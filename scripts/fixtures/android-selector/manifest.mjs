import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const endpoint = 'https://android-selector.example.test/updates/version.json'
export const offlineRetryLabel = 'Instalar actualización · consulta sin red'
const portal = 'https://android-selector.example.test/'

export function renderFixtureIndex(html, apk, version) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) || !apk.length) {
    throw new Error('Se requieren la versión de ensayo y los bytes de la APK firmada.')
  }
  if (html.includes('id="homegym-android-selector-fixture"') || !/<head(?:\s[^>]*)?>/i.test(html)) {
    throw new Error('Se requiere un index.html sin el manifiesto de ensayo.')
  }
  const manifest = JSON.stringify({
    version,
    url: portal,
    sha256: createHash('sha256').update(apk).digest('hex'),
  })
  // Interceptar solo el anuncio. El puente y el plugin de Android siguen activos.
  const script = [
    '<script id="homegym-android-selector-fixture">',
    '{',
    'const endpoint = ' + JSON.stringify(endpoint),
    'const manifest = ' + JSON.stringify(manifest),
    'const fetchFromNetwork = window.fetch.bind(window)',
    'window.fetch = (input, options) => {',
    '  const request = input instanceof Request ? input : null',
    '  const url = request ? request.url : String(input)',
    "  const method = options && options.method != null ? options.method : (request ? request.method : 'GET')",
    "  if (url !== endpoint || method.toUpperCase() !== 'GET') return fetchFromNetwork(input, options)",
    '  const signal = options && options.signal != null ? options.signal : (request && request.signal)',
    '  if (signal && signal.aborted) return Promise.reject(signal.reason)',
    '  const permission = Array.from(document.querySelectorAll(\'aside [role="status"]\')).find(node =>',
    "    node.textContent.startsWith('Autoriza a HomeGym a instalar aplicaciones desde esta fuente en Ajustes de Android.'))",
    '  if (permission) {',
    // El estado permanece visible al volver de Ajustes. Marcar el control solo
    // después de que el fallo haya podido llegar al componente de React.
    '    const panel = permission.closest("aside")',
    '    window.setTimeout(() => {',
    '      if (!panel.isConnected) return',
    '      const button = Array.from(panel.querySelectorAll("button")).find(node =>',
    '        node.textContent === "Instalar actualización")',
    '      if (button) {',
    '        button.textContent = ' + JSON.stringify(offlineRetryLabel),
    '        button.setAttribute("aria-label", button.textContent)',
    '      }',
    '    }, 0)',
    "    return Promise.reject(new TypeError('Sin red en el anuncio de ensayo.'))",
    '  }',
    "  return Promise.resolve(new Response(manifest, { headers: { 'Content-Type': 'application/json' } }))",
    '}',
    '}',
    '</script>',
  ].join('\n')
  return html.replace(/<head(?:\s[^>]*)?>/i, head => head + script)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [index, apk, version, ...extra] = process.argv.slice(2)
  if (!index || !apk || !version || extra.length) {
    throw new Error('Uso: node manifest.mjs <index.html anterior> <APK posterior firmada> <versión posterior>')
  }
  process.stdout.write(renderFixtureIndex(readFileSync(index, 'utf8'), readFileSync(apk), version))
}
