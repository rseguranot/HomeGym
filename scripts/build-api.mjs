import { build } from 'esbuild'
await build({
  entryPoints: ['server/lambda.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: 'private/backend/index.js',
  logLevel: 'info',
})
