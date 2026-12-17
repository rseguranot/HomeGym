import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempDisposableSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { App, Stack, aws_dynamodb as dynamo, aws_s3 as s3 } from 'aws-cdk-lib'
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

const identitySettings = {
  userPoolId: 'us-east-1_Ficticio', clientId: 'clienteficticio',
  appOrigin: 'https://piloto.example.test', ownerSub: '00000000-0000-4000-8000-000000000001',
}

function fixture({ prepareBundle, withAccess = false }: {
  prepareBundle?: (bundleDir: string) => void
  withAccess?: boolean
} = {}) {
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
  const photoApi = new PhotoApi(stack, 'PhotoApi', {
    bundleDir,
    access: withAccess ? {
      ...identitySettings,
      bucket: new s3.Bucket(stack, 'PhotoBucket', { blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL }),
      table: new dynamo.Table(stack, 'AccountsTable', { partitionKey: { name: 'pk', type: dynamo.AttributeType.STRING } }),
    } : undefined,
  })
  const assembly = app.synth()
  assert.deepEqual(assembly.manifest.missing ?? [], [])
  const assets = readdirSync(outdir).filter(name => name.startsWith('asset.'))
  assert.equal(assets.length, 1)
  const assetDir = join(outdir, assets[0])
  const staged = readdirSync(assetDir, { recursive: true, withFileTypes: true })
  const files = staged.filter(entry => entry.isFile())
    .map(entry => relative(assetDir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort()
  return {
    files, template: Template.fromJSON(assembly.getStackArtifact(stack.artifactId).template),
    sessionArn: stack.resolve(photoApi.sessionRole?.roleArn),
  }
}

test('conserva el artefacto nativo completo y prepara la Lambda apagada sin invocadores', () => {
  const { files, template, sessionArn } = fixture()
  assert.deepEqual(files, Object.keys(bundleFiles).sort())
  assert.equal(sessionArn, undefined)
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
  assert.throws(() => fixture({ prepareBundle: dir => rmSync(join(dir, 'index.js')) }), /Falta private\/photo-api\/index\.js/)
  assert.throws(() => fixture({
    prepareBundle: dir => writeFileSync(join(dir, 'package.json'), '{"type":"module"}'),
  }), /commonjs/)
})

test('rechaza un paquete sin Sharp o libvips y un smoke copiado al asset', () => {
  for (const file of [binding, vips]) {
    assert.throws(() => fixture({ prepareBundle: dir => rmSync(join(dir, file)) }), /Faltan los binarios nativos/)
  }
  assert.throws(() => fixture({
    prepareBundle: dir => writeFileSync(join(dir, smoke), 'Contenido de prueba'),
  }), /debe contener solo/)
})

const arn = (id: string) => ({ 'Fn::GetAtt': [id, 'Arn'] })
const ref = (id: string) => ({ Ref: id })

function synthAccess() {
  const { template, sessionArn } = fixture({ withAccess: true })
  const resources = template.toJSON().Resources
  const executionRole = template.getResourceId('AWS::IAM::Role', {
    Properties: { AssumeRolePolicyDocument: { Statement: [{ Principal: { Service: 'lambda.amazonaws.com' } }] } },
  })
  const sessionRole = template.getResourceId('AWS::IAM::Role', {
    Properties: { AssumeRolePolicyDocument: { Statement: [{ Principal: { AWS: arn(executionRole) } }] } },
  })
  assert.deepEqual(sessionArn, arn(sessionRole))
  return { template, resources, executionRole, sessionRole }
}

test('sintetiza la función con Store limitado y vincula únicamente su sesión para S3', () => {
  const { template, resources, executionRole, sessionRole } = synthAccess()
  const fn = template.getResourceId('AWS::Lambda::Function')
  const table = template.getResourceId('AWS::DynamoDB::Table')
  const bucket = template.getResourceId('AWS::S3::Bucket')
  const logGroup = template.getResourceId('AWS::Logs::LogGroup')
  const policy = template.getResourceId('AWS::IAM::Policy')
  assert.deepEqual(resources[fn].Properties.Role, arn(executionRole))
  assert.deepEqual(resources[fn].Properties.Environment.Variables, {
    PROGRESS_PHOTOS_API: 'enabled', TABLE_NAME: ref(table), PROGRESS_PHOTOS_BUCKET: ref(bucket),
    PROGRESS_PHOTOS_ROLE_ARN: arn(sessionRole), APP_ORIGIN: identitySettings.appOrigin,
    OWNER_SUB: identitySettings.ownerSub, USER_POOL_ID: identitySettings.userPoolId, CLIENT_ID: identitySettings.clientId,
  })
  assert.deepEqual(resources[policy].Properties.Roles, [ref(executionRole)])
  assert.equal(resources[executionRole].Properties.ManagedPolicyArns, undefined)
  assert.equal(resources[executionRole].Properties.Policies, undefined)
  assert.deepEqual(resources[policy].Properties.PolicyDocument.Statement, [
    { Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Effect: 'Allow', Resource: arn(logGroup) },
    {
      Action: ['dynamodb:GetItem', 'dynamodb:ConditionCheckItem'], Effect: 'Allow', Resource: arn(table),
      Condition: {
        'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['login:*', 'account:*', 'accounts:owner', 'family:*', 'photos:*'] },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      },
    },
    {
      Action: ['dynamodb:PutItem', 'dynamodb:DeleteItem'], Effect: 'Allow', Resource: arn(table),
      Condition: {
        'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['photos:*'] },
        Null: { 'dynamodb:LeadingKeys': 'false' },
        StringEquals: { 'dynamodb:EnclosingOperation': 'TransactWriteItems' },
      },
    },
    { Action: ['sts:AssumeRole', 'sts:TagSession'], Effect: 'Allow', Resource: arn(sessionRole) },
  ])
  assert.deepEqual(Object.values(resources).map(resource => (resource as { Type: string }).Type).sort(), [
    'AWS::DynamoDB::Table', 'AWS::IAM::Policy', 'AWS::IAM::Role', 'AWS::IAM::Role',
    'AWS::Lambda::Function', 'AWS::Logs::LogGroup', 'AWS::S3::Bucket',
  ])
})

test('cada sesión queda limitada a una acción y una clave con escritura cifrada y condicional', () => {
  const { template, resources, executionRole, sessionRole } = synthAccess()
  const bucket = template.getResourceId('AWS::S3::Bucket')
  const role = resources[sessionRole].Properties
  const uuid = '????????-????-4???-????-????????????'
  assert.deepEqual(role.AssumeRolePolicyDocument.Statement, [{
    Action: ['sts:AssumeRole', 'sts:TagSession'], Effect: 'Allow', Principal: { AWS: arn(executionRole) },
    Condition: {
      Null: { 'aws:TagKeys': 'false', 'sts:TransitiveTagKeys': 'true' },
      'ForAllValues:StringEquals': { 'aws:TagKeys': ['hgProfileId', 'hgPhotoId', 'hgAction'] },
      StringEquals: { 'aws:RequestTag/hgAction': ['GetObject', 'PutObject', 'DeleteObject'] },
      StringLike: { 'aws:RequestTag/hgProfileId': uuid, 'aws:RequestTag/hgPhotoId': uuid },
      StringNotLike: { 'aws:RequestTag/hgProfileId': '*/*', 'aws:RequestTag/hgPhotoId': '*/*' },
    },
  }])
  assert.equal(role.ManagedPolicyArns, undefined)
  const object = { 'Fn::Join': ['', [arn(bucket), '/progress/v1/${aws:PrincipalTag/hgProfileId}/${aws:PrincipalTag/hgPhotoId}']] }
  const signedRequest = (action: string) => ({
    'aws:PrincipalTag/hgAction': action, 's3:authType': 'REST-HEADER', 's3:ResourceAccount': ref('AWS::AccountId'),
  })
  const tls = { 'aws:SecureTransport': 'true' }
  assert.deepEqual(role.Policies, [{
    PolicyName: 'OnePhoto', PolicyDocument: {
      Version: '2012-10-17',
      Statement: [
        {
          Action: 's3:GetObject', Effect: 'Allow', Resource: object,
          Condition: { Bool: tls, StringEquals: signedRequest('GetObject') },
        },
        {
          Action: 's3:PutObject', Effect: 'Allow', Resource: object,
          Condition: {
            Bool: tls,
            StringEquals: {
              ...signedRequest('PutObject'), 's3:if-none-match': '*', 's3:x-amz-server-side-encryption': 'AES256',
            },
          },
        },
        {
          Action: 's3:DeleteObject', Effect: 'Allow', Resource: object,
          Condition: { Bool: tls, StringEquals: signedRequest('DeleteObject') },
        },
      ],
    },
  }])
})
