import { build } from 'esbuild'
import { mkdir, writeFile } from 'node:fs/promises'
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
const result = await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: dir + '/index.js',
  metafile: true,
  write: false,
  logLevel: 'info',
})

// El adaptador de pago solo se ensaya fuera de las Lambdas desplegables.
// Revisar también las importaciones externas que esbuild no incluye en los bytes.
const inputs = Object.entries(result.metafile.inputs)
const modules = inputs.flatMap(([path, input]) => [path, ...input.imports.map(dependency => dependency.path)])
const paidInference = /(?:^|\/)(?:server\/providers\/nova-lite\.ts|@aws-sdk\/client-bedrock(?:-[\w-]+)?)(?:$|\/)/
if (modules.some(path => paidInference.test(path.replaceAll('\\', '/')))) {
  throw new Error('El paquete incluye un adaptador de IA de pago y no se puede preparar para el piloto.')
}

await mkdir(dir, { recursive: true })
for (const file of result.outputFiles) await writeFile(file.path, file.contents)
if (option) await writeFile(dir + '/package.json', '{"type":"commonjs"}\n')
