import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { verifyPilotOutputs } from './pilot-outputs.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const required = {
  VITE_ACCOUNT_API: ['https://hgcheckapi7421.execute-api.us-east-1.amazonaws.com/account', 'hgcheckapi7421'],
  VITE_COGNITO_DOMAIN: ['https://hg-check-domain-7421.auth.us-east-1.amazoncognito.com', 'hg-check-domain-7421'],
  VITE_COGNITO_ISSUER: ['https://cognito-idp.us-east-1.amazonaws.com/us-east-1_HgCheckIssuer7421', 'HgCheckIssuer7421'],
  VITE_COGNITO_CLIENT_ID: ['hgCheckPublicClient7421', 'hgCheckPublicClient7421'],
}
const pilotOrigin = 'https://piloto.example.test'
const pilotOutputs = Object.entries({
  AppOriginUrl: pilotOrigin,
  AccountEndpoint: required.VITE_ACCOUNT_API[0],
  CognitoDomain: required.VITE_COGNITO_DOMAIN[0],
  CognitoIssuer: required.VITE_COGNITO_ISSUER[0],
  ClientId: required.VITE_COGNITO_CLIENT_ID[0],
  UserPoolId: 'us-east-1_HgCheckIssuer7421',
  RedirectUri: pilotOrigin + '/',
  GoogleCallback: required.VITE_COGNITO_DOMAIN[0] + '/oauth2/idpresponse',
}).map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue }))
const unrelated = 'VITE_BUILD_ISOLATION_PROBE'
const photosFlag = 'VITE_PROGRESS_PHOTOS'
const androidUpdate = 'VITE_ANDROID_UPDATE_URL'
const debugChannel = 'updates/android-debug.json'
const markers = { ...required, [unrelated]: ['hgCheckUnrelated7421', 'hgCheckUnrelated7421'] }
const modes = [
  { mode: 'demo', config: 'vite.config.ts', simulator: false },
  { mode: 'android', config: 'vite.config.ts', simulator: false },
  { mode: 'android-release', config: 'vite.config.ts', simulator: false },
  { mode: 'lab', config: 'vite.simulator.config.ts', simulator: true },
  { mode: 'simulator', config: 'vite.simulator.config.ts', simulator: true },
  { mode: 'pilot', config: 'vite.config.ts', simulator: false },
]

function assertPublicEnv({ mode, env, define, build }) {
  if (mode.startsWith('android')) assert.equal(build.target, 'chrome69')
  if (mode === 'pilot') {
    const environment = Object.fromEntries(Object.keys(required).map(name =>
      [name, JSON.parse(define?.['import.meta.env.' + name] ?? 'null')]))
    verifyPilotOutputs({ rows: pilotOutputs, environment, pilotOrigin, demoOrigin: 'https://demo.example.test' })
  }
  const configValues = JSON.stringify({ env, define })
  assert.equal(define?.['import.meta.env.' + photosFlag], mode === 'pilot' ? '"enabled"' : undefined,
    mode + ' expone el interruptor de fotos fuera del piloto.')
  for (const [name, [, marker]] of Object.entries(markers)) {
    if (mode === 'pilot' && Object.hasOwn(required, name)) continue
    assert.ok(!Object.hasOwn(env, name) && !Object.hasOwn(define ?? {}, 'import.meta.env.' + name),
      mode + ' expone ' + name + ' en la configuración resuelta de Vite.')
    assert.ok(!configValues.includes(marker),
      mode + ' incluye el centinela de ' + name + ' en sus constantes de compilación.')
  }
}

function checkModules(mode, bundle) {
  let nativeCompat = false
  for (const output of Object.values(bundle)) {
    if (output.type !== 'chunk') continue
    for (const [moduleId, module] of Object.entries(output.modules)) {
      if (module.renderedLength === 0) continue
      const id = moduleId.replaceAll('\\', '/').split('?')[0]
      if (id.endsWith('/src/android-compat.ts')) nativeCompat = true
      const oidc = id.includes('/node_modules/oidc-client-ts/')
      const account = /\/src\/(?:data\/accountClient\.ts|ui\/(?:AccountApp|LabCoach)\.tsx)$/.test(id)
      const photoPanel = id.endsWith('/src/ui/PrivateProgressPhotos.tsx') ||
        id.endsWith('/src/ui/accounts/PhotoExportPanel.tsx')
      assert.ok(mode === 'pilot' || !photoPanel, mode + ' incluye el panel privado de fotos.')
      assert.ok(mode === 'pilot' || !oidc, mode + ' incluye OIDC en ' + output.fileName + '.')
      assert.ok(mode === 'pilot' || mode === 'lab' || !account,
        mode + ' incluye ' + id.slice(id.lastIndexOf('/src/') + 1) + ' en ' + output.fileName + '.')
    }
  }
  assert.equal(nativeCompat, mode.startsWith('android'), mode + ' tiene una entrada de compatibilidad inesperada.')
}

async function verifyFiles(outDir, { mode, simulator }, releaseEndpoint = mode === 'android-release' ? '' : undefined) {
  const files = (await readdir(outDir, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))
  assert.ok(files.includes(join(outDir, 'index.html')), mode + ' debe incluir index.html.')
  assert.equal(files.includes(join(outDir, 'simulador', 'index.html')), simulator,
    mode + ' contiene un conjunto de entradas HTML incorrecto.')
  assert.ok(files.some(file => file.endsWith('.js')), mode + ' debe incluir los módulos compilados.')

  const seen = new Set()
  let androidPortal = false
  let includesReleaseEndpoint = false
  for (const file of files) {
    const contents = await readFile(file)
    if (file.endsWith('.js') && contents.includes('Preparar APK de Android')) androidPortal = true
    if (releaseEndpoint !== undefined && file.endsWith('.js')) {
      assert.ok(!contents.includes(debugChannel), mode + ' incluye el canal debug en la compilación Release.')
      includesReleaseEndpoint ||= !!releaseEndpoint && contents.includes(releaseEndpoint)
    }
    if (mode === 'pilot') {
      for (const fixture of ['ana@example.test', 'juan@example.test', 'lab-alex', 'Entrar al laboratorio']) {
        assert.ok(!contents.includes(fixture), 'El piloto incluye perfiles de muestra en ' + relative(outDir, file) + '.')
      }
    }
    for (const [name, [value, marker]] of Object.entries(markers)) {
      if (!contents.includes(marker)) continue
      assert.ok(mode === 'pilot' && Object.hasOwn(required, name),
        mode + ' filtró ' + name + ' en ' + relative(outDir, file) + '.')
      // La configuración debe llegar al código ejecutable del piloto.
      if (file.endsWith('.js') && contents.includes(value)) seen.add(name)
    }
  }
  if (releaseEndpoint) assert.ok(includesReleaseEndpoint, mode + ' no emite la URL configurada para Release.')
  assert.equal(androidPortal, mode === 'pilot', mode + ' tiene una entrada inesperada al portal de Android.')
  if (mode === 'pilot') {
    for (const name of Object.keys(required)) {
      assert.ok(seen.has(name), 'El JavaScript del piloto no contiene ' + name + '.')
    }
  }
}

const directory = await mkdtemp(join(tmpdir(), 'homegym-build-isolation-'))
const previous = Object.fromEntries([...Object.keys(markers), photosFlag, androidUpdate].map(name => [name, process.env[name]]))
function compile({ mode, config }, name = mode, inspect = false) {
  return build({
    root,
    configFile: join(root, config),
    mode,
    logLevel: 'silent',
    cacheDir: join(directory, 'cache-' + name),
    build: { outDir: join(directory, name), emptyOutDir: true },
    plugins: inspect ? [{
      name: 'homegym-check-build-isolation',
      configResolved: assertPublicEnv,
      generateBundle(_options, bundle) { checkModules(mode, bundle) },
    }] : [],
  })
}

try {
  for (const [name, [value]] of Object.entries(markers)) process.env[name] = value
  process.env[photosFlag] = 'enabled'
  delete process.env[androidUpdate]
  for (const target of modes) {
    try {
      await compile(target, target.mode, true)
      await verifyFiles(join(directory, target.mode), target)
      console.log('Aislamiento verificado para ' + target.mode + '.')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const assertion = message.match(/^AssertionError: (.+)$/m)?.[1]
      console.error('Falló la verificación de ' + target.mode + '. ' + (assertion ?? message))
      process.exitCode = 1
    }
  }

  const android = modes.find(target => target.mode === 'android-release')
  for (const [name, endpoint] of [
    ['android-release-disabled', ''],
    ['android-fixture', 'https://android-selector.example.test/updates/version.json'],
  ]) {
    process.env[androidUpdate] = endpoint
    await compile(android, name, true)
    await verifyFiles(join(directory, name), android, endpoint)
  }
  console.log('Android Release usa solo el canal configurado.')

  // Un valor vacío tiene prioridad sobre .env y equivale a una variable requerida ausente.
  const missing = 'VITE_COGNITO_CLIENT_ID'
  process.env[missing] = ''
  await assert.rejects(() => compile(modes.find(target => target.mode === 'pilot'), 'pilot-incomplete'),
    error => typeof error?.message === 'string' && error.message.includes(missing),
    'El piloto debe rechazar una configuración sin ' + missing + '.')
  console.log('El piloto rechaza la configuración incompleta.')
} finally {
  for (const [name, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  await rm(directory, { recursive: true, force: true })
}
