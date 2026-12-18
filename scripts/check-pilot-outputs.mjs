import { readFile } from 'node:fs/promises'
import { loadEnv } from 'vite'
import { verifyPilotOutputs } from './pilot-outputs.mjs'

const [file, pilotOrigin, demoOrigin, ...extra] = process.argv.slice(2)
if (!file || !pilotOrigin || !demoOrigin || extra.length) {
  console.error('Uso: npm run pilot:check -- <salidas.json> <origen-piloto> <origen-demo>')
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
  verifyPilotOutputs({ rows, environment, pilotOrigin, demoOrigin })
  console.log('Variables del piloto, región, pool, origen y retornos verificados con las salidas locales.')
} catch (error) {
  console.error(error instanceof Error ? error.message : 'No se pudo verificar el piloto.')
  process.exitCode = 1
}
