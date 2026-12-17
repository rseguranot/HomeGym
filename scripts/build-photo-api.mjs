import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { checkPhotoApiPackage, requirePhotoApiRuntime } from './check-photo-api-package.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const modules = [
  'sharp', '@img/sharp-linux-x64', '@img/sharp-libvips-linux-x64', '@img/colour', 'detect-libc', 'semver',
]

async function lockedModules() {
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
  const selected = new Map()
  for (const name of modules) {
    const path = join('node_modules', name)
    const record = lock.packages?.[`node_modules/${name}`]
    if (!record?.version || !record.integrity ||
        Object.keys(lock.packages).some(key => key.startsWith(`node_modules/${name}/node_modules/`))) {
      throw new Error(`Revisa la entrada fijada y las dependencias de ${name} en package-lock.json.`)
    }
    const installed = JSON.parse(await readFile(join(root, path, 'package.json'), 'utf8'))
    if (installed.name !== name || installed.version !== record.version ||
        Object.keys(installed.dependencies ?? {}).some(dependency => !modules.includes(dependency))) {
      throw new Error(`La instalación de ${name} no coincide con el cierre fijado. Ejecuta npm ci con dev y optional.`)
    }
    selected.set(name, { path, installed })
  }
  const sharp = selected.get('sharp').installed
  for (const native of modules.slice(1, 3)) {
    const installed = selected.get(native).installed
    if (sharp.optionalDependencies?.[native] !== installed.version ||
        !installed.os?.includes('linux') || !installed.cpu?.includes('x64') ||
        !installed.libc?.includes('glibc')) {
      throw new Error(`El binario fijado de ${native} debe corresponder a Linux x64 con glibc.`)
    }
  }
  const binding = selected.get('@img/sharp-linux-x64').installed
  if (binding.optionalDependencies?.['@img/sharp-libvips-linux-x64'] !==
      selected.get('@img/sharp-libvips-linux-x64').installed.version) {
    throw new Error('No coincide la versión de libvips que declara el binario de Sharp.')
  }
  return selected
}

if (process.argv.length !== 2) throw new Error('Este script no admite argumentos.')
requirePhotoApiRuntime()
const selected = await lockedModules()
const outputParent = join(await realpath(root), 'private')
await mkdir(outputParent, { recursive: true })
if (await realpath(outputParent) !== outputParent) throw new Error('El directorio private debe estar dentro del proyecto.')
const output = join(outputParent, 'photo-api')
const staged = await mkdtemp(join(outputParent, 'photo-api-build-'))
const asset = join(staged, 'asset')
const smoke = join(staged, 'photo-api-smoke.cjs')
const bundler = {
  absWorkingDir: root, bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['sharp'],
}

try {
  await build({
    ...bundler, entryPoints: ['server/photo-lambda.ts'], outfile: join(asset, 'index.js'), logLevel: 'info',
  })
  const { outputFiles } = await build({ ...bundler, entryPoints: ['server/photos/normalize.ts'], write: false })
  const normalizerSource = outputFiles[0].text
  await writeFile(smoke, normalizerSource)
  await writeFile(join(asset, 'package.json'), '{"type":"commonjs"}\n')
  for (const { path } of selected.values()) {
    const target = join(asset, path)
    await mkdir(dirname(target), { recursive: true })
    await cp(join(root, path), target, { recursive: true })
  }
  await checkPhotoApiPackage(asset, normalizerSource)
  const previous = await lstat(output).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (previous && !previous.isDirectory()) throw new Error('private/photo-api debe ser un directorio de compilación.')
  if (previous) await rm(output, { recursive: true })
  await rename(asset, output)
  await rename(smoke, join(outputParent, 'photo-api-smoke.cjs'))
  console.log('Artefacto privado de fotos verificado en', output)
} finally {
  await rm(staged, { recursive: true, force: true })
}
