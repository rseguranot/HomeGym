import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { App } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { AccountStack } from '../stack.js'

const release = {
  key: 'pilot/homegym-0.14.0.apk',
  objectVersion: 'revisionFicticia+1/2',
  version: '0.14.0',
  versionCode: 14,
  sha256: 'A'.repeat(64),
  families: ['10101010-1010-4010-8010-101010101010', '20202020-2020-4020-8020-202020202020'],
}

function synth(androidDownload?: unknown) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'homegym-android-'))
  try {
    const backend = join(dir.path, 'backend')
    mkdirSync(backend)
    writeFileSync(join(backend, 'index.js'), 'exports.handler = async () => ({ statusCode: 204 })')
    const app = new App({
      context: androidDownload === undefined ? {} : { androidDownload },
      outdir: join(dir.path, 'out'),
      autoSynth: false,
      analyticsReporting: false,
    })
    const stack = new AccountStack(app, 'TestAndroid', backend)
    const assembly = app.synth()
    assert.deepEqual(assembly.manifest.missing ?? [], [])
    return Template.fromJSON(assembly.getStackArtifact(stack.artifactId).template)
  } finally {
    dir.remove()
  }
}

const original = synth()
const prepare = synth('prepare')
const enabled = synth(release)
const handler = original.getResourceId('AWS::Lambda::Function')
const bucket = enabled.getResourceId('AWS::S3::Bucket', {
  Properties: { VersioningConfiguration: { Status: 'Enabled' } },
})
const resources = (template: Template) => template.toJSON().Resources
const env = (template: Template) => resources(template)[handler].Properties.Environment.Variables
const arn = (id: string) => ({ 'Fn::GetAtt': [id, 'Arn'] })
const objectArn = (key: string) => ({ 'Fn::Join': ['', [arn(bucket), '/' + key]] })

test('la plantilla por defecto y el modo de preparación dejan cerrada la descarga', () => {
  original.resourceCountIs('AWS::S3::Bucket', 1)
  prepare.resourceCountIs('AWS::S3::Bucket', 2)
  for (const type of ['AWS::ApiGatewayV2::Route', 'AWS::Lambda::Permission', 'AWS::IAM::Policy']) {
    assert.deepEqual(prepare.findResources(type), original.findResources(type))
  }
  assert.deepEqual(env(prepare), env(original))
  assert.doesNotMatch(JSON.stringify(env(original)), /ANDROID_APK_/)
  assert.equal(original.toJSON().Outputs.AndroidReleaseBucketName, undefined)
})

test('conserva el bucket privado y las versiones tanto al preparar como al activar', () => {
  const resource = resources(prepare)[bucket]
  assert.deepEqual(resources(enabled)[bucket], resource)
  assert.equal(resource.DeletionPolicy, 'Retain')
  assert.equal(resource.UpdateReplacePolicy, 'Retain')
  assert.deepEqual(resource.Properties, {
    BucketEncryption: { ServerSideEncryptionConfiguration: [
      { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
    ] },
    OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true,
    },
    VersioningConfiguration: { Status: 'Enabled' },
  })
  const tlsOnly = {
    Bucket: { Ref: bucket },
    PolicyDocument: {
      Statement: [{
        Action: 's3:*', Effect: 'Deny', Principal: { AWS: '*' }, Resource: [arn(bucket), objectArn('*')],
        Condition: { Bool: { 'aws:SecureTransport': 'false' } },
      }],
      Version: '2012-10-17',
    },
  }
  for (const template of [prepare, enabled]) {
    const policyId = template.getResourceId('AWS::S3::BucketPolicy', { Properties: tlsOnly })
    assert.equal(resources(template)[policyId].DeletionPolicy, 'Retain')
    assert.equal(resources(template)[policyId].UpdateReplacePolicy, 'Retain')
    assert.deepEqual(template.toJSON().Outputs, {
      ...original.toJSON().Outputs,
      AndroidReleaseBucketName: {
        Description: 'Bucket privado para las versiones de Android del piloto.',
        Value: { Ref: bucket },
      },
    })
  }
})

test('añade al rol de cuentas solo lectura de la versión configurada y mantiene los datos en Lambda', () => {
  const policy = enabled.getResourceId('AWS::IAM::Policy')
  const executionRole = enabled.getResourceId('AWS::IAM::Role')
  const before = resources(original)[policy].Properties.PolicyDocument
  const after = resources(enabled)[policy].Properties
  assert.deepEqual(after.Roles, [{ Ref: executionRole }])
  assert.deepEqual(after.PolicyDocument, {
    ...before,
    Statement: [...before.Statement, {
      Action: 's3:GetObjectVersion',
      Effect: 'Allow',
      Resource: objectArn(release.key),
      Condition: { StringEquals: { 's3:VersionId': release.objectVersion } },
    }],
  })
  assert.deepEqual(env(enabled), {
    ...env(original),
    ANDROID_APK_BUCKET: { Ref: bucket },
    ANDROID_APK_KEY: release.key,
    ANDROID_APK_VERSION_ID: release.objectVersion,
    ANDROID_APK_VERSION: release.version,
    ANDROID_APK_VERSION_CODE: '14',
    ANDROID_APK_SHA256: 'a'.repeat(64),
    ANDROID_APK_FAMILIES: JSON.stringify(release.families),
  })
})

test('reutiliza el handler, la integración y CORS con permiso exacto para la ruta nueva', () => {
  enabled.resourceCountIs('AWS::Lambda::Function', 1)
  enabled.resourceCountIs('AWS::ApiGatewayV2::Route', 2)
  enabled.resourceCountIs('AWS::Lambda::Permission', 2)
  for (const type of ['AWS::ApiGatewayV2::Api', 'AWS::ApiGatewayV2::Integration']) {
    assert.deepEqual(enabled.findResources(type), original.findResources(type))
  }
  const accountRoute = original.getResourceId('AWS::ApiGatewayV2::Route')
  const existing = resources(original)[accountRoute].Properties
  assert.deepEqual(resources(enabled)[accountRoute].Properties, existing)
  enabled.hasResourceProperties('AWS::ApiGatewayV2::Route', Match.objectEquals({
    ...existing, RouteKey: 'POST /account/android-download',
  }))
  const api = enabled.getResourceId('AWS::ApiGatewayV2::Api')
  enabled.hasResourceProperties('AWS::Lambda::Permission', Match.objectEquals({
    Action: 'lambda:InvokeFunction',
    FunctionName: arn(handler),
    Principal: 'apigateway.amazonaws.com',
    SourceArn: { 'Fn::Join': ['', [
      'arn:', { Ref: 'AWS::Partition' }, ':execute-api:', { Ref: 'AWS::Region' },
      ':', { Ref: 'AWS::AccountId' }, ':', { Ref: api }, '/$default/POST/account/android-download',
    ]] },
  }))
})

test('rechaza activación sin parámetros, comodines y metadatos o familias inválidos', () => {
  for (const value of [
    'enabled', true, {}, { ...release, key: 'pilot/*/homegym.apk' },
    { ...release, key: 'pilot/../homegym.apk' }, { ...release, key: 'pilot//homegym.apk' },
    { ...release, key: '_pilot/homegym.apk' },
    { ...release, objectVersion: 'null' }, { ...release, objectVersion: '${aws:username}' },
    { ...release, version: '0.14' }, { ...release, version: '0.014.0' },
    { ...release, versionCode: 0 }, { ...release, sha256: '001a' },
    { ...release, families: [] }, { ...release, families: ['ceibas'] },
    { ...release, families: [release.families[0], release.families[0]] },
  ]) assert.throws(() => synth(value), /contexto androidDownload/)
})
