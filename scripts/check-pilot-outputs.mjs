import { readFile } from 'node:fs/promises'
import { loadEnv } from 'vite'
import { verifyPilotLive, verifyPilotOutputs } from './pilot-outputs.mjs'
import { readPilotAndroidManifest } from './pilot-static.mjs'

const [file, pilotOrigin, demoOrigin, ...extra] = process.argv.slice(2)
const live = extra[0] === '--en-vivo'
const android = live && extra.length === 3 && extra[1] === '--android' ? extra[2] : undefined
if (!file || !pilotOrigin || !demoOrigin || (extra.length && !(live && (extra.length === 1 || android)))) {
  console.error('Uso: npm run pilot:check -- <salidas.json> <origen-piloto> <origen-demo> [--en-vivo [--android <manifest.json|apagado>]]')
  process.exit(1)
}

let rows
let environment
try {
  rows = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
} catch {
  console.error('No se pudo leer el JSON de salidas de HomeGymAccounts.')
  process.exit(1)
}
try {
  environment = loadEnv('pilot', process.cwd(), 'VITE_')
} catch {
  console.error('No se pudo cargar el ambiente de Vite del piloto.')
  process.exit(1)
}

try {
  const settings = { rows, environment, pilotOrigin, demoOrigin }
  if (live) {
    let androidManifest
    if (android === 'apagado') androidManifest = null
    else if (android) {
      let data
      try { data = JSON.parse((await readFile(android, 'utf8')).replace(/^\uFEFF/, '')) }
      catch { throw new Error('No se pudo leer el manifiesto local de Android.') }
      androidManifest = readPilotAndroidManifest(data)
    }
    await verifyPilotLive({ ...settings, androidManifest })
    console.log('Configuración local, metadatos de Cognito, CORS y rechazo de acceso sin sesión verificados.')
    if (android) console.log('Anuncio Android y rechazo de la descarga sin autorización verificados.')
  } else {
    verifyPilotOutputs(settings)
    console.log('Variables del piloto, región, pool, origen y retornos verificados con las salidas locales.')
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'No se pudo verificar el piloto.')
  process.exitCode = 1
}
