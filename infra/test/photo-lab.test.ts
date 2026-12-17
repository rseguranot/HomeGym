import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { App } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { PhotoLabStack } from '../photo-lab-stack.js'

const config = {
  mode: 'manual-synthetic', account: '000000000000', region: 'us-east-1',
  userPoolId: 'us-east-1_Ficticio', clientId: 'clienteficticio',
  appOrigin: 'https://fotos.example.test', ownerSub: '00000000-0000-4000-8000-000000000001',
}
const arn = (id: string) => ({ 'Fn::GetAtt': [id, 'Arn'] })
const ref = (id: string) => ({ Ref: id })

function fixture({ value = config, apiAsset = true, workerAsset = true }: {
  value?: unknown
  apiAsset?: boolean
  workerAsset?: boolean
} = {}) {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'homegym-photo-iam-lab-'))
  const put = (file: string, content: string) => {
    const path = join(temp.path, 'private', file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  if (apiAsset) {
    put('photo-api/index.js', 'exports.handler = async () => ({ statusCode: 503 })')
    put('photo-api/package.json', '{"type":"commonjs"}')
    put('photo-api/node_modules/@img/sharp-linux-x64/lib/sharp-linux-x64-0.35.6.node', 'Sharp ficticio')
    put('photo-api/node_modules/@img/sharp-libvips-linux-x64/lib/libvips-cpp.so.8.18.8', 'libvips ficticio')
  }
  if (workerAsset) {
    put('photo-worker/index.js', 'exports.handler = async () => ({ status: "ficticio" })')
    put('photo-worker/package.json', '{"type":"commonjs"}')
  }
  const app = new App({
    outdir: join(temp.path, 'out'), autoSynth: false, analyticsReporting: false,
    // Las opciones de la pila de cuentas no configuran este laboratorio.
    context: { androidDownload: 'prepare', progressPhotoAccess: 'enabled', progressPhotoCleanup: 'prepare' },
  })
  const stack = new PhotoLabStack(app, value, join(temp.path, 'private'))
  const assembly = app.synth()
  assert.deepEqual(assembly.manifest.missing ?? [], [])
  assert.deepEqual(assembly.stacks.map(item => item.stackName), ['HomeGymPhotoIamLab'])
  const artifact = assembly.getStackArtifact(stack.artifactId)
  assert.equal(artifact.environment.name, 'aws://000000000000/us-east-1')
  assert.equal(artifact.templateFile, 'HomeGymPhotoIamLab.template.json')
  return Template.fromJSON(artifact.template)
}

test('solo sintetiza las funciones de laboratorio y sus ARN para invocación manual', () => {
  const template = fixture()
  const resources = template.toJSON().Resources
  const table = template.getResourceId('AWS::DynamoDB::Table')
  const bucket = template.getResourceId('AWS::S3::Bucket')
  const api = template.getResourceId('AWS::Lambda::Function', {
    Properties: { Environment: { Variables: { PROGRESS_PHOTOS_API: 'enabled' } } },
  })
  const worker = template.getResourceId('AWS::Lambda::Function', {
    Properties: { Environment: { Variables: { PROGRESS_PHOTO_CLEANUP: 'enabled' } } },
  })
  const role = (id: string) => template.getResourceId('AWS::IAM::Role', {
    Properties: { AssumeRolePolicyDocument: { Statement: Match.arrayWith([Match.objectLike({
      Principal: { AWS: resources[id].Properties.Role },
    })]) } },
  })
  const apiSession = role(api)
  const deleteSession = role(worker)
  const type = (resource: unknown) => (resource as { Type: string }).Type
  assert.deepEqual(Object.values(resources).map(type).sort(), [
    'AWS::DynamoDB::Table', 'AWS::IAM::Policy', 'AWS::IAM::Policy',
    'AWS::IAM::Role', 'AWS::IAM::Role', 'AWS::IAM::Role', 'AWS::IAM::Role', 'AWS::IAM::Role',
    'AWS::Lambda::Function', 'AWS::Lambda::Function', 'AWS::Logs::LogGroup', 'AWS::Logs::LogGroup',
    'AWS::S3::Bucket', 'AWS::S3::BucketPolicy', 'AWS::Scheduler::Schedule', 'AWS::Scheduler::ScheduleGroup',
  ])
  assert.deepEqual(resources[api].Properties.Environment.Variables, {
    PROGRESS_PHOTOS_API: 'enabled', TABLE_NAME: ref(table), PROGRESS_PHOTOS_BUCKET: ref(bucket),
    PROGRESS_PHOTOS_ROLE_ARN: arn(apiSession), APP_ORIGIN: config.appOrigin,
    OWNER_SUB: config.ownerSub, USER_POOL_ID: config.userPoolId, CLIENT_ID: config.clientId,
  })
  assert.equal(resources[api].Properties.Timeout, 28)
  assert.deepEqual(resources[worker].Properties.Environment.Variables, {
    PROGRESS_PHOTO_CLEANUP: 'enabled', TABLE_NAME: ref(table), PROGRESS_PHOTOS_BUCKET: ref(bucket),
    PROGRESS_PHOTO_DELETE_ROLE_ARN: arn(deleteSession),
  })
  template.hasResourceProperties('AWS::Scheduler::Schedule', { State: 'DISABLED', Target: { Arn: arn(worker) } })
  assert.deepEqual(template.toJSON().Outputs, {
    PhotoApiFunctionArn: { Value: arn(api) },
    PhotoCleanupFunctionArn: { Value: arn(worker) },
  })
})

test('el bucket mantiene TLS y solo exceptúa los dos roles de sesión del laboratorio', () => {
  const template = fixture()
  const resources = template.toJSON().Resources
  const apiSession = template.getResourceId('AWS::IAM::Role', {
    Properties: { Policies: Match.arrayWith([Match.objectLike({ PolicyName: 'OnePhoto' })]) },
  })
  const deleteSession = template.getResourceId('AWS::IAM::Role', {
    Properties: { Policies: Match.arrayWith([Match.objectLike({ PolicyName: 'DeleteOnePhoto' })]) },
  })
  const bucket = template.getResourceId('AWS::S3::Bucket')
  const policy = template.getResourceId('AWS::S3::BucketPolicy')
  const objects = { 'Fn::Join': ['', [arn(bucket), '/*']] }
  assert.deepEqual(resources[policy].Properties.PolicyDocument.Statement, [
    {
      Action: 's3:*', Effect: 'Deny', Principal: { AWS: '*' }, Resource: [arn(bucket), objects],
      Condition: { Bool: { 'aws:SecureTransport': 'false' } },
    },
    {
      Sid: 'IsolateLabPhotos', Action: 's3:*', Effect: 'Deny', Principal: { AWS: '*' }, Resource: objects,
      Condition: { ArnNotEquals: { 'aws:PrincipalArn': [arn(apiSession), arn(deleteSession)] } },
    },
  ])
  assert.deepEqual(resources[bucket].Properties.PublicAccessBlockConfiguration, {
    BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true,
  })
  assert.deepEqual(resources[bucket].Properties.OwnershipControls, { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] })
  assert.deepEqual(resources[bucket].Properties.BucketEncryption.ServerSideEncryptionConfiguration, [
    { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
  ])
  assert.equal(resources[bucket].Properties.VersioningConfiguration, undefined)
  assert.equal(resources[bucket].Properties.CorsConfiguration, undefined)
  assert.equal(resources[bucket].Properties.WebsiteConfiguration, undefined)
})

test('exige un destino explícito, configuración sintética exacta y ambos artefactos', () => {
  for (const value of [
    null, {}, { ...config, mode: 'enabled' }, { ...config, account: 'default' },
    { ...config, region: 'us-gov-west-1', userPoolId: 'us-gov-west-1_Ficticio' },
    { ...config, userPoolId: 'us-west-2_Ficticio' }, { ...config, appOrigin: 'https://fotos.example.test/' },
    { ...config, ownerSub: 'UNASSIGNED' }, { ...config, clientId: '' }, { ...config, progressPhotoAccess: 'enabled' },
  ]) {
    assert.throws(() => fixture({ value }), /laboratorio manual con datos ficticios y un destino AWS explícito/)
  }
  assert.throws(() => fixture({ apiAsset: false }), /Falta private\/photo-api\/index\.js/)
  assert.throws(() => fixture({ workerAsset: false }), /Falta private\/photo-worker\/index\.js/)
})
