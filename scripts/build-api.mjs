import { build } from 'esbuild'
import { writeFile } from 'node:fs/promises'
const args = process.argv.slice(2)
const targets = {
  '--photo-worker': ['server/photo-worker.ts', 'private/photo-worker'],
  '--cognito-erasure-worker': ['server/cognito-erasure-lambda.ts', 'private/cognito-erasure-worker'],
  '--cognito-signup-guard': ['server/cognito-signup-lambda.ts', 'private/cognito-signup-guard'],
}
const [option] = args
if (args.length > 1 || option && !Object.hasOwn(targets, option)) {
  throw new Error('Opción de empaquetado no reconocida.')
}
const [entry, dir] = option ? targets[option] : ['server/lambda.ts', 'private/backend']
await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: dir + '/index.js',
  logLevel: 'info',
})
if (option) await writeFile(dir + '/package.json', '{"type":"commonjs"}\n')
