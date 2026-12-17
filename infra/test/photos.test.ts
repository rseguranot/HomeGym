import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { App } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { AccountStack } from '../stack.js'

function synth(context: Record<string, string> = {}) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'homegym-photos-'))
  try {
    const src = join(tmp.path, 'backend')
    mkdirSync(src)
    writeFileSync(join(src, 'index.js'), 'exports.handler = async () => ({ statusCode: 204 })')
    if (context.progressPhotoCleanup === 'prepare') {
      const worker = join(tmp.path, 'photo-worker')
      mkdirSync(worker)
      writeFileSync(join(worker, 'index.js'), 'exports.handler = async () => ({ status: "disabled" })')
      writeFileSync(join(worker, 'package.json'), '{"type":"commonjs"}')
    }
    if (context.progressPhotoApi === 'prepare') {
      const api = join(tmp.path, 'photo-api')
      const sharp = join(api, 'node_modules/sharp')
      const binding = join(api, 'node_modules/@img/sharp-linux-x64/lib')
      const vips = join(api, 'node_modules/@img/sharp-libvips-linux-x64/lib')
      for (const folder of [sharp, binding, vips]) mkdirSync(folder, { recursive: true })
      writeFileSync(join(api, 'index.js'), 'exports.handler = async () => ({ statusCode: 503 })')
      writeFileSync(join(api, 'package.json'), '{"type":"commonjs"}')
      writeFileSync(join(sharp, 'package.json'), '{"name":"sharp"}')
      writeFileSync(join(binding, 'sharp-linux-x64-0.35.6.node'), 'binding ficticio')
      writeFileSync(join(vips, 'libvips-cpp.so.8.18.8'), 'libvips ficticio')
    }
    const app = new App({ outdir: join(tmp.path, 'out'), context, autoSynth: false, analyticsReporting: false })
    const stack = new AccountStack(app, 'TestPhotos', src)
    const assembly = app.synth()
    assert.deepEqual(assembly.manifest.missing ?? [], [])
    return Template.fromJSON(assembly.getStackArtifact(stack.artifactId).template)
  } finally {
    tmp.remove()
  }
}

const closed = synth()
const enabled = synth({ progressPhotoAccess: 'enabled' })
const prepared = synth({ progressPhotoCleanup: 'prepare' })
const apiPrepared = synth({ progressPhotoApi: 'prepare' })
const bothPrepared = synth({ progressPhotoApi: 'prepare', progressPhotoCleanup: 'prepare' })
const bucket = closed.getResourceId('AWS::S3::Bucket')
const arn = (id: string) => ({ 'Fn::GetAtt': [id, 'Arn'] })
const objectArn = (key: string) => ({ 'Fn::Join': ['', [arn(bucket), '/' + key]] })
const handler = closed.getResourceId('AWS::Lambda::Function')
const executionRole = closed.getResourceId('AWS::IAM::Role')
const access = enabled.getResourceId('AWS::IAM::Role', { Properties: { Policies: Match.anyValue() } })

test('preparar el limpiador agrega un Worker desactivado y conserva el cierre del bucket y la API', () => {
  closed.resourceCountIs('AWS::Scheduler::Schedule', 0)
  prepared.resourceCountIs('AWS::Lambda::Function', 2)
  prepared.hasResourceProperties('AWS::Scheduler::Schedule', { State: 'DISABLED' })
  prepared.hasResourceProperties('AWS::Lambda::Function', {
    Environment: { Variables: { PROGRESS_PHOTO_CLEANUP: 'disabled' } },
  })
  for (const type of ['AWS::S3::BucketPolicy', 'AWS::ApiGatewayV2::Route']) {
    assert.deepEqual(prepared.findResources(type), closed.findResources(type))
  }
  assert.throws(() => synth({ progressPhotoCleanup: 'enabled' }), /solo admite prepare/)
})

test('preparar la API de fotos conserva el bucket privado, la API de cuentas y la ausencia de invocación externa', () => {
  apiPrepared.resourceCountIs('AWS::Lambda::Function', 2)
  apiPrepared.resourceCountIs('AWS::Lambda::Url', 0)
  bothPrepared.resourceCountIs('AWS::Lambda::Function', 3)
  bothPrepared.hasResourceProperties('AWS::Scheduler::Schedule', { State: 'DISABLED' })
  apiPrepared.hasResourceProperties('AWS::Lambda::Function', {
    Runtime: 'nodejs24.x', Architectures: ['x86_64'],
    Environment: { Variables: { PROGRESS_PHOTOS_API: 'disabled' } },
  })
  for (const type of ['AWS::S3::BucketPolicy', 'AWS::ApiGatewayV2::Route', 'AWS::Lambda::Permission']) {
    assert.deepEqual(apiPrepared.findResources(type), closed.findResources(type))
    assert.deepEqual(bothPrepared.findResources(type), closed.findResources(type))
  }
  assert.throws(() => synth({ progressPhotoApi: 'enabled' }), /solo admite prepare/)
  assert.throws(() => synth({ progressPhotoApi: 'prepare', progressPhotoAccess: 'enabled' }), /acceso anterior/)
})

test('el bucket es privado, cifrado, sin ACL, CORS ni sitio web en ambas configuraciones', () => {
  const resource = closed.toJSON().Resources[bucket]
  assert.deepEqual(enabled.findResources('AWS::S3::Bucket'), { [bucket]: resource })
  const props = resource.Properties
  assert.deepEqual(props.PublicAccessBlockConfiguration, {
    BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true,
  })
  assert.deepEqual(props.OwnershipControls, { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] })
  assert.deepEqual(props.BucketEncryption.ServerSideEncryptionConfiguration, [
    { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
  ])
  assert.equal(props.CorsConfiguration, undefined)
  assert.equal(props.WebsiteConfiguration, undefined)
  assert.equal(props.AccessControl, undefined)
})

test('solo caducan cargas incompletas y no quedan versiones al borrar una foto', () => {
  const resource = closed.toJSON().Resources[bucket]
  assert.equal(resource.DeletionPolicy, 'Retain')
  assert.equal(resource.UpdateReplacePolicy, 'Retain')
  assert.equal(resource.Properties.VersioningConfiguration, undefined)
  assert.deepEqual(resource.Properties.LifecycleConfiguration.Rules, [
    { Id: 'AbortIncompleteUploads', Status: 'Enabled', AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } },
  ])
})

test('se conserva la política que deniega HTTP y bloquea objetos salvo al rol habilitado', () => {
  for (const template of [closed, enabled]) {
    const policy = template.toJSON().Resources[template.getResourceId('AWS::S3::BucketPolicy')]
    assert.equal(policy.DeletionPolicy, 'Retain')
    assert.equal(policy.UpdateReplacePolicy, 'Retain')
    assert.deepEqual(policy.Properties.Bucket, { Ref: bucket })
    const deny = { Action: 's3:*', Effect: 'Deny', Principal: { AWS: '*' } }
    assert.deepEqual(policy.Properties.PolicyDocument.Statement, [
      { ...deny, Resource: [arn(bucket), objectArn('*')], Condition: { Bool: { 'aws:SecureTransport': 'false' } } },
      {
        ...deny, Sid: 'IsolateProgressPhotos', Resource: objectArn('*'),
        ...(template === enabled && { Condition: { ArnNotEquals: { 'aws:PrincipalArn': arn(access) } } }),
      },
    ])
  }
})

test('un valor genérico de contexto no abre el acceso a las fotos', () => {
  const unexpected = synth({ progressPhotoAccess: 'true' })
  assert.deepEqual(unexpected.toJSON(), closed.toJSON())
})

test('la activación explícita solo añade las referencias privadas al entorno de la Lambda', () => {
  const current = closed.toJSON()
  const pilot = enabled.toJSON()
  closed.resourceCountIs('AWS::IAM::Role', 1)
  enabled.resourceCountIs('AWS::IAM::Role', 2)
  assert.deepEqual(pilot.Resources[executionRole], current.Resources[executionRole])
  assert.deepEqual(enabled.findResources('AWS::IAM::Policy'), closed.findResources('AWS::IAM::Policy'))
  const original = current.Resources[handler].Properties.Environment.Variables
  assert.doesNotMatch(JSON.stringify(original), /PHOTO/i)
  assert.deepEqual(pilot.Resources[handler].Properties.Environment.Variables, {
    ...original, PROGRESS_PHOTOS_BUCKET: { Ref: bucket }, PROGRESS_PHOTOS_ROLE_ARN: arn(access),
  })
  assert.deepEqual(pilot.Outputs, current.Outputs)
  assert.doesNotMatch(JSON.stringify(pilot.Outputs), /photo|bucket/i)
  assert.deepEqual(enabled.findResources('AWS::ApiGatewayV2::Route'), closed.findResources('AWS::ApiGatewayV2::Route'))
  for (const template of [closed, enabled]) {
    template.resourceCountIs('AWS::CloudFront::Distribution', 0)
    template.resourceCountIs('AWS::S3::AccessPoint', 0)
    template.resourceCountIs('AWS::IAM::ManagedPolicy', 0)
    template.resourceCountIs('AWS::Lambda::Function', 1)
  }
})

test('solo el rol de cuentas puede pedir una sesión etiquetada para un perfil, una foto y una operación', () => {
  const role = enabled.toJSON().Resources[access].Properties
  const uuid = '????????-????-4???-????-????????????'
  assert.deepEqual(role.AssumeRolePolicyDocument.Statement, [{
    Effect: 'Allow', Action: ['sts:AssumeRole', 'sts:TagSession'], Principal: { AWS: arn(executionRole) },
    Condition: {
      Null: { 'aws:TagKeys': 'false', 'sts:TransitiveTagKeys': 'true' },
      'ForAllValues:StringEquals': { 'aws:TagKeys': ['hgProfileId', 'hgPhotoId', 'hgAction'] },
      StringEquals: { 'aws:RequestTag/hgAction': ['GetObject', 'PutObject', 'DeleteObject'] },
      StringLike: { 'aws:RequestTag/hgProfileId': uuid, 'aws:RequestTag/hgPhotoId': uuid },
      StringNotLike: { 'aws:RequestTag/hgProfileId': '*/*', 'aws:RequestTag/hgPhotoId': '*/*' },
    },
  }])
})

test('cada sesión se limita al objeto exacto sin listar, usar enlaces firmados ni sobrescribir', () => {
  const role = enabled.toJSON().Resources[access].Properties
  assert.equal(role.ManagedPolicyArns, undefined)
  assert.equal(role.Policies.length, 1)
  const policy = role.Policies[0].PolicyDocument
  assert.equal(policy.Version, '2012-10-17')
  const resource = objectArn('progress/v1/${aws:PrincipalTag/hgProfileId}/${aws:PrincipalTag/hgPhotoId}')
  const allow = (action: string, extra = {}) => ({
    Action: 's3:' + action, Effect: 'Allow', Resource: resource,
    Condition: {
      StringEquals: {
        'aws:PrincipalTag/hgAction': action, 's3:authType': 'REST-HEADER',
        's3:ResourceAccount': { Ref: 'AWS::AccountId' }, ...extra,
      },
    },
  })
  assert.deepEqual(policy.Statement, [
    allow('GetObject'),
    allow('PutObject', { 's3:if-none-match': '*', 's3:x-amz-server-side-encryption': 'AES256' }),
    allow('DeleteObject'),
  ])
})
