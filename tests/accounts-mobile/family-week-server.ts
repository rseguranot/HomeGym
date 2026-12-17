// Proceso del ensayo E7. Sirve el laboratorio normal, con el reloj del escenario.
import { readFileSync } from 'node:fs'

const clock = process.env.HG_E7_CLOCK
if (!clock) throw new Error('Falta el reloj del ensayo E7.')
const buildRoot = process.env.HG_E7_BUILD_ROOT
if (buildRoot) process.chdir(buildRoot)

Date.now = () => {
  const now = Number(readFileSync(clock, 'utf8'))
  if (!Number.isSafeInteger(now) || now <= 0) throw new Error('Reloj E7 inválido.')
  return now
}
await import('../../server/lab')
