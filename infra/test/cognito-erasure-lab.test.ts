import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempDisposableSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { App } from 'aws-cdk-lib'
import { Template } from 'aws-cdk-lib/assertions'
import { CognitoErasureLabStack } from '../cognito-erasure-lab.js'

const configuration = { mode: 'manual-synthetic', account: '000000000000', region: 'us-east-1' }
const guardBundle = 'cognito-signup-guard'
const workerBundle = 'cognito-erasure-worker'
const arn = (id: string) => ({ 'Fn::GetAtt': [id, 'Arn'] })
const ref = (id: string) => ({ Ref: id })

function synth(config: unknown, omit?: string) {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'homegym-cognito-erasure-lab-'))
  for (const bundle of [guardBundle, workerBundle]) {
    if (bundle === omit) continue
    const dir = join(temp.path, 'private', bundle)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'index.js'), `exports.handler = async () => ({ bundle: '${bundle}' })`)
    writeFileSync(join(dir, 'package.json'), '{"type":"commonjs"}')
    writeFileSync(join(dir, 'fixture.txt'), 'Este archivo queda fuera del paquete.')
  }
  const outdir = join(temp.path, 'out')
  const app = new App({ outdir, autoSynth: false, analyticsReporting: false })
  const stack = new CognitoErasureLabStack(app, config, join(temp.path, 'private'))
  const assembly = app.synth()
  assert.deepEqual(assembly.manifest.missing ?? [], [])
  assert.deepEqual(assembly.stacks.map(item => item.stackName), ['HomeGymCognitoErasureLab'])
  const artifact = assembly.getStackArtifact(stack.artifactId)
  assert.equal(artifact.environment.name, 'aws://000000000000/us-east-1')
  assert.equal(artifact.templateFile, 'HomeGymCognitoErasureLab.template.json')
  const assets = readdirSync(outdir).filter(name => name.startsWith('asset.'))
  assert.equal(assets.length, 2)
  for (const dir of assets) assert.deepEqual(readdirSync(join(outdir, dir)).sort(), ['index.js', 'package.json'])
  return Template.fromJSON(artifact.template)
}

const prepared = synth(configuration)
const attached = synth({ ...configuration, attachGuard: true })
const pool = prepared.getResourceId('AWS::Cognito::UserPool')
const table = prepared.getResourceId('AWS::DynamoDB::Table')
const signup = prepared.getResourceId('AWS::Lambda::Function', {
  Properties: { Environment: { Variables: { COGNITO_SIGNUP_GUARD: 'enabled' } } },
})
const worker = prepared.getResourceId('AWS::Lambda::Function', {
  Properties: { Environment: { Variables: { COGNITO_ERASURE_WORKER: 'disabled' } } },
})

test('prepara sin trigger ni worker habilitado y adjunta la guardia sin una referencia circular', () => {
  const before = prepared.toJSON().Resources
  const after = structuredClone(attached.toJSON().Resources)
  assert.equal(before[pool].Properties.LambdaConfig, undefined)
  assert.equal(after[pool].DependsOn, undefined)
  assert.deepEqual(after[pool].Properties.LambdaConfig, {
    PreSignUp: {
      'Fn::Join': ['', ['arn:', ref('AWS::Partition'), ':lambda:us-east-1:000000000000:function:HomeGymCognitoErasureLab-SignupGuard']],
    },
  })
  assert.deepEqual(after[signup].Properties.Environment.Variables, {
    COGNITO_SIGNUP_GUARD: 'enabled', USER_POOL_ID: ref(pool), TABLE_NAME: ref(table),
  })
  assert.deepEqual(after[worker].Properties.Environment.Variables, {
    COGNITO_ERASURE_WORKER: 'enabled', USER_POOL_ID: ref(pool), TABLE_NAME: ref(table),
  })
  delete after[pool].Properties.LambdaConfig
  after[worker].Properties.Environment.Variables.COGNITO_ERASURE_WORKER = 'disabled'
  assert.deepEqual(after, before)
})

test('no incluye Scheduler, proveedores, clientes, rutas ni permisos automáticos al operador', () => {
  const resources = prepared.toJSON().Resources
  assert.deepEqual(Object.values(resources).map(resource => (resource as { Type: string }).Type).sort(), [
    'AWS::Cognito::UserPool', 'AWS::DynamoDB::Table', 'AWS::IAM::Policy', 'AWS::IAM::Policy',
    'AWS::IAM::Role', 'AWS::IAM::Role', 'AWS::Lambda::Function', 'AWS::Lambda::Function',
    'AWS::Lambda::Permission', 'AWS::Logs::LogGroup', 'AWS::Logs::LogGroup',
  ])
  prepared.hasResourceProperties('AWS::Cognito::UserPool', {
    AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
  })
  prepared.hasResourceProperties('AWS::DynamoDB::Table', {
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }], BillingMode: 'PAY_PER_REQUEST',
  })
  const permission = prepared.getResourceId('AWS::Lambda::Permission')
  assert.deepEqual(resources[permission].Properties, {
    Action: 'lambda:InvokeFunction', FunctionName: arn(signup), Principal: 'cognito-idp.amazonaws.com',
    SourceArn: arn(pool), SourceAccount: configuration.account,
  })
})

test('el guard solo lee la barrera y el worker modifica la cola y actúa en el pool exacto', () => {
  const resources = attached.toJSON().Resources
  const policy = (fn: string) => {
    const role = resources[fn].Properties.Role['Fn::GetAtt'][0]
    const logGroup = resources[fn].Properties.LoggingConfig.LogGroup.Ref
    assert.equal(resources[role].Properties.ManagedPolicyArns, undefined)
    assert.equal(resources[role].Properties.Policies, undefined)
    assert.deepEqual(resources[role].Properties.AssumeRolePolicyDocument.Statement, [{
      Action: 'sts:AssumeRole', Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' },
    }])
    const id = attached.getResourceId('AWS::IAM::Policy', { Properties: { Roles: [ref(role)] } })
    const [log, ...statements] = resources[id].Properties.PolicyDocument.Statement
    assert.deepEqual(log, { Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Effect: 'Allow', Resource: arn(logGroup) })
    return statements
  }
  const partitions = (keys: string[]) => ({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': keys } })
  const requirePartition = { 'dynamodb:LeadingKeys': 'false' }
  assert.deepEqual(policy(signup), [{
    Action: 'dynamodb:GetItem', Effect: 'Allow', Resource: arn(table),
    Condition: {
      ...partitions(['cognito-delete:job:*']),
      'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['pk'] },
      StringEqualsIfExists: { 'dynamodb:Select': 'SPECIFIC_ATTRIBUTES' },
      Null: { ...requirePartition, 'dynamodb:Attributes': 'false' },
    },
  }])
  const transaction = { 'dynamodb:EnclosingOperation': 'TransactWriteItems' }
  assert.deepEqual(policy(worker), [
    {
      Action: ['dynamodb:GetItem', 'dynamodb:ConditionCheckItem'], Effect: 'Allow', Resource: arn(table),
      Condition: {
        ...partitions(['cognito-delete:pending', 'cognito-delete:job:*', 'cognito-delete:revoked:*', 'login:*']),
        Null: requirePartition,
      },
    },
    {
      Action: 'dynamodb:PutItem', Effect: 'Allow', Resource: arn(table),
      Condition: { ...partitions(['cognito-delete:pending', 'cognito-delete:job:*']), Null: requirePartition, StringEquals: transaction },
    },
    {
      Action: 'dynamodb:DeleteItem', Effect: 'Allow', Resource: arn(table),
      Condition: { ...partitions(['cognito-delete:job:*']), Null: requirePartition, StringEquals: transaction },
    },
    { Action: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminDeleteUser'], Effect: 'Allow', Resource: arn(pool) },
  ])
})

test('exige opt-in, destino concreto y ambos paquetes', () => {
  for (const config of [
    null, {}, { ...configuration, mode: 'enabled' }, { ...configuration, account: 'default' },
    { ...configuration, region: 'us-gov-west-1' }, { ...configuration, region: 'us-east-99' },
    { ...configuration, region: ' us-east-1 ' }, { ...configuration, attachGuard: false },
    { ...configuration, userPoolId: 'us-east-1_OtroPool' },
  ]) assert.throws(() => synth(config), /destino AWS explícito y el modo manual-synthetic/)
  assert.throws(() => synth(configuration, guardBundle), /Falta private\/cognito-signup-guard\/index\.js/)
  assert.throws(() => synth(configuration, workerBundle), /Falta private\/cognito-erasure-worker\/index\.js/)
})
