import { build } from 'esbuild'
import { writeFile } from 'node:fs/promises'
const args = process.argv.slice(2)
const worker = args.length === 1 && args[0] === '--photo-worker'
if (args.length && !worker) throw new Error('Opción de empaquetado no reconocida.')
await build({
  entryPoints: [worker ? 'server/photo-worker.ts' : 'server/lambda.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: worker ? 'private/photo-worker/index.js' : 'private/backend/index.js',
  logLevel: 'info',
})
if (worker) await writeFile('private/photo-worker/package.json', '{"type":"commonjs"}\n')
