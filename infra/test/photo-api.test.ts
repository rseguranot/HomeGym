import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempDisposableSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { App, Stack } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { PhotoApi } from '../photo-api.js'

const binding = 'node_modules/@img/sharp-linux-x64/lib/sharp-linux-x64-0.35.6.node'
const vips = 'node_modules/@img/sharp-libvips-linux-x64/lib/libvips-cpp.so.8.18.8'
const smoke = 'photo-api-smoke.cjs'
const bundleFiles = {
  'index.js': 'exports.handler = async () => ({ statusCode: 503 })',
  'package.json': '{"type":"commonjs"}',
  'node_modules/sharp/package.json': '{"name":"sharp"}',
  'node_modules/@img/sharp-linux-x64/index.cjs': 'module.exports = {}',
  [binding]: 'Binario ficticio de Sharp para la síntesis',
  [vips]: 'Biblioteca ficticia de libvips para la síntesis',
}

function fixture(prepareBundle?: (bundleDir: string) => void) {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'homegym-photo-api-'))
  const bundleDir = join(temp.path, 'photo-api')
  for (const [file, content] of Object.entries(bundleFiles)) {
    const path = join(bundleDir, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  writeFileSync(join(temp.path, smoke), 'throw new Error("Fixture externo")')
  prepareBundle?.(bundleDir)

  const outdir = join(temp.path, 'out')
  const app = new App({ outdir, autoSynth: false, analyticsReporting: false })
  const stack = new Stack(app, 'PhotoApiFixture')
  new PhotoApi(stack, 'PhotoApi', { bundleDir })
  const assembly = app.synth()
  assert.deepEqual(assembly.manifest.missing ?? [], [])
  const assets = readdirSync(outdir).filter(name => name.startsWith('asset.'))
  assert.equal(assets.length, 1)
  const assetDir = join(outdir, assets[0])
  const staged = readdirSync(assetDir, { recursive: true, withFileTypes: true })
  const files = staged.filter(entry => entry.isFile())
    .map(entry => relative(assetDir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort()
  return { files, template: Template.fromJSON(assembly.getStackArtifact(stack.artifactId).template) }
}

test('conserva el artefacto nativo completo y prepara la Lambda apagada sin invocadores', () => {
  const { files, template } = fixture()
  assert.deepEqual(files, Object.keys(bundleFiles).sort())
  const resources = template.toJSON().Resources
  const role = template.getResourceId('AWS::IAM::Role')
  const logGroup = template.getResourceId('AWS::Logs::LogGroup')
  template.hasResourceProperties('AWS::Lambda::Function', {
    Runtime: 'nodejs24.x', Architectures: ['x86_64'], Handler: 'index.handler',
    Environment: { Variables: Match.exact({ PROGRESS_PHOTOS_API: 'disabled' }) },
    LoggingConfig: { LogGroup: { Ref: logGroup } }, Role: { 'Fn::GetAtt': [role, 'Arn'] },
  })
  assert.deepEqual(Object.values(resources).map(resource => (resource as { Type: string }).Type).sort(), [
    'AWS::IAM::Policy', 'AWS::IAM::Role', 'AWS::Lambda::Function', 'AWS::Logs::LogGroup',
  ])
  const roleProps = resources[role].Properties
  assert.deepEqual(roleProps.AssumeRolePolicyDocument.Statement, [{
    Action: 'sts:AssumeRole', Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' },
  }])
  assert.equal(roleProps.ManagedPolicyArns, undefined)
  assert.equal(roleProps.Policies, undefined)
  const policy = template.getResourceId('AWS::IAM::Policy')
  assert.deepEqual(resources[policy].Properties.Roles, [{ Ref: role }])
  assert.deepEqual(resources[policy].Properties.PolicyDocument.Statement, [{
    Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Effect: 'Allow',
    Resource: { 'Fn::GetAtt': [logGroup, 'Arn'] },
  }])
})

test('rechaza un punto de entrada incompleto o un manifiesto ESM', () => {
  assert.throws(() => fixture(dir => rmSync(join(dir, 'index.js'))), /Falta private\/photo-api\/index\.js/)
  assert.throws(() => fixture(dir => writeFileSync(join(dir, 'package.json'), '{"type":"module"}')), /commonjs/)
})

test('rechaza un paquete sin Sharp o libvips y un smoke copiado al asset', () => {
  for (const file of [binding, vips]) {
    assert.throws(() => fixture(dir => rmSync(join(dir, file))), /Faltan los binarios nativos/)
  }
  assert.throws(() => fixture(dir => writeFileSync(join(dir, smoke), 'Contenido de prueba')), /debe contener solo/)
})
