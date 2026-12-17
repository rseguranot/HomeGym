import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempDisposableSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { App, Stack, aws_dynamodb as dynamo, aws_s3 as s3 } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { PhotoCleanup } from '../photo-cleanup.js'

function fixture(bundle: 'valid' | 'missing' | 'empty' = 'valid') {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'homegym-photo-cleanup-'))
  try {
    const bundleDir = join(temp.path, 'worker')
    const outdir = join(temp.path, 'out')
    mkdirSync(bundleDir)
    if (bundle !== 'missing') writeFileSync(join(bundleDir, 'index.js'),
      bundle === 'valid' ? 'exports.handler = async () => ({ status: "disabled" })' : '')
    writeFileSync(join(bundleDir, 'package.json'), '{"type":"commonjs"}')
    writeFileSync(join(bundleDir, 'extra-fixture.txt'), 'Contenido ficticio que queda fuera del paquete.')
    const app = new App({ outdir, autoSynth: false, analyticsReporting: false })
    const stack = new Stack(app, 'PhotoCleanupFixture')
    const bucket = new s3.Bucket(stack, 'ExistingBucket', { blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL })
    const table = new dynamo.Table(stack, 'ExistingTable', {
      partitionKey: { name: 'pk', type: dynamo.AttributeType.STRING }, billingMode: dynamo.BillingMode.PAY_PER_REQUEST,
    })
    const worker = new PhotoCleanup(stack, 'PhotoCleanup', { bucket, table, bundleDir })
    const assembly = app.synth()
    assert.deepEqual(assembly.manifest.missing ?? [], [])
    const files = readdirSync(outdir, { recursive: true, encoding: 'utf8' })
    const staged = files.filter(file => /[/\\]index\.js$/.test(file))
    assert.equal(staged.length, 1)
    return {
      template: Template.fromJSON(assembly.getStackArtifact(stack.artifactId).template),
      files: readdirSync(join(outdir, dirname(staged[0]))).sort(),
      deleteArn: stack.resolve(worker.deleteRole.roleArn),
    }
  } finally {
    temp.remove()
  }
}

const { template, files, deleteArn } = fixture()
const resources = template.toJSON().Resources
const arn = (id: string) => ({ 'Fn::GetAtt': [id, 'Arn'] })
const ref = (id: string) => ({ Ref: id })
const bucket = template.getResourceId('AWS::S3::Bucket')
const table = template.getResourceId('AWS::DynamoDB::Table')
const worker = template.getResourceId('AWS::Lambda::Function')
const role = (service: string) => template.getResourceId('AWS::IAM::Role', {
  Properties: { AssumeRolePolicyDocument: { Statement: Match.arrayWith([Match.objectLike({
    Principal: { Service: service },
  })]) } },
})
const executionRole = role('lambda.amazonaws.com')
const schedulerRole = role('scheduler.amazonaws.com')
const deleteRole = template.getResourceId('AWS::IAM::Role', {
  Properties: { AssumeRolePolicyDocument: { Statement: Match.arrayWith([Match.objectLike({
    Principal: { AWS: arn(executionRole) },
  })]) } },
})

test('empaqueta solo el bundle del Worker y mantiene cerradas las invocaciones manuales', () => {
  assert.deepEqual(files, ['index.js', 'package.json'])
  const fn = resources[worker].Properties
  assert.equal(fn.Runtime, 'nodejs24.x')
  assert.equal(fn.Handler, 'index.handler')
  assert.equal(fn.Timeout, 60)
  assert.equal(fn.ReservedConcurrentExecutions, 1)
  assert.deepEqual(fn.Role, arn(executionRole))
  assert.deepEqual(fn.Environment.Variables, {
    TABLE_NAME: ref(table), PROGRESS_PHOTOS_BUCKET: ref(bucket),
    PROGRESS_PHOTO_DELETE_ROLE_ARN: deleteArn, PROGRESS_PHOTO_CLEANUP: 'disabled',
  })
  assert.deepEqual(deleteArn, arn(deleteRole))
  template.resourceCountIs('AWS::S3::BucketPolicy', 0)
  template.resourceCountIs('AWS::ApiGatewayV2::Api', 0)
  template.resourceCountIs('AWS::Lambda::Permission', 0)
  template.resourceCountIs('AWS::Lambda::Url', 0)
})

test('el horario deshabilitado solo puede invocar la función exacta desde su grupo', () => {
  const group = template.getResourceId('AWS::Scheduler::ScheduleGroup')
  const schedule = template.getResourceId('AWS::Scheduler::Schedule')
  assert.deepEqual(resources[schedule].Properties, {
    FlexibleTimeWindow: { Mode: 'OFF' },
    GroupName: ref(group),
    ScheduleExpression: 'rate(1 minute)',
    State: 'DISABLED',
    Target: { Arn: arn(worker), Input: '{}', RoleArn: arn(schedulerRole) },
  })
  const scheduler = resources[schedulerRole].Properties
  assert.deepEqual(scheduler.AssumeRolePolicyDocument.Statement, [{
    Action: 'sts:AssumeRole', Effect: 'Allow', Principal: { Service: 'scheduler.amazonaws.com' },
    Condition: { StringEquals: { 'aws:SourceAccount': ref('AWS::AccountId'), 'aws:SourceArn': arn(group) } },
  }])
  assert.deepEqual(scheduler.Policies, [{
    PolicyName: 'InvokeWorker', PolicyDocument: {
      Version: '2012-10-17',
      Statement: [{ Action: 'lambda:InvokeFunction', Effect: 'Allow', Resource: arn(worker) }],
    },
  }])
})

test('la sesión de S3 permite únicamente borrar el objeto etiquetado', () => {
  const role = resources[deleteRole].Properties
  const uuid = '????????-????-4???-????-????????????'
  assert.deepEqual(role.AssumeRolePolicyDocument.Statement, [{
    Action: ['sts:AssumeRole', 'sts:TagSession'], Effect: 'Allow', Principal: { AWS: arn(executionRole) },
    Condition: {
      Null: { 'aws:TagKeys': 'false', 'sts:TransitiveTagKeys': 'true' },
      'ForAllValues:StringEquals': { 'aws:TagKeys': ['hgProfileId', 'hgPhotoId', 'hgAction'] },
      StringEquals: { 'aws:RequestTag/hgAction': 'DeleteObject' },
      StringLike: { 'aws:RequestTag/hgProfileId': uuid, 'aws:RequestTag/hgPhotoId': uuid },
      StringNotLike: { 'aws:RequestTag/hgProfileId': '*/*', 'aws:RequestTag/hgPhotoId': '*/*' },
    },
  }])
  assert.deepEqual(role.Policies, [{
    PolicyName: 'DeleteOnePhoto', PolicyDocument: {
      Version: '2012-10-17',
      Statement: [{
        Action: 's3:DeleteObject', Effect: 'Allow',
        Resource: { 'Fn::Join': ['', [arn(bucket), '/progress/v1/${aws:PrincipalTag/hgProfileId}/${aws:PrincipalTag/hgPhotoId}']] },
        Condition: { StringEquals: {
          'aws:PrincipalTag/hgAction': 'DeleteObject', 's3:authType': 'REST-HEADER',
          's3:ResourceAccount': ref('AWS::AccountId'),
        } },
      }],
    },
  }])
  assert.equal(role.ManagedPolicyArns, undefined)
})

test('el rol de ejecución solo puede acceder a photos:* mediante las operaciones usadas por Store', () => {
  const logs = template.getResourceId('AWS::Logs::LogGroup')
  const policyId = template.getResourceId('AWS::IAM::Policy')
  const { Roles, PolicyDocument } = resources[policyId].Properties
  assert.deepEqual(Roles, [ref(executionRole)])
  const queueKeys = {
    'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['photos:*'] },
    Null: { 'dynamodb:LeadingKeys': 'false' },
  }
  assert.deepEqual(PolicyDocument.Statement, [
    { Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Effect: 'Allow', Resource: arn(logs) },
    {
      Action: ['dynamodb:GetItem', 'dynamodb:ConditionCheckItem'], Effect: 'Allow', Resource: arn(table),
      Condition: queueKeys,
    },
    {
      Action: ['dynamodb:PutItem', 'dynamodb:DeleteItem'], Effect: 'Allow', Resource: arn(table),
      Condition: { ...queueKeys, StringEquals: { 'dynamodb:EnclosingOperation': 'TransactWriteItems' } },
    },
    { Action: ['sts:AssumeRole', 'sts:TagSession'], Effect: 'Allow', Resource: arn(deleteRole) },
  ])
})

test('falla en síntesis si falta el bundle o está vacío', () => {
  assert.throws(() => fixture('missing'), /Falta private\/photo-worker\/index\.js/)
  assert.throws(() => fixture('empty'), /Falta private\/photo-worker\/index\.js/)
})
