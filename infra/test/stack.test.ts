import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { after, test } from 'node:test'
import { App } from 'aws-cdk-lib'
import { Template } from 'aws-cdk-lib/assertions'
import { AccountStack } from '../stack.js'

// El material sintético nunca se utiliza desde app.ts ni se escribe en private/.
// Evitar que la sincronización de OneDrive bloquee el cambio de nombre atómico de CDK.
const scratch = resolve(tmpdir())
const tmp = mkdtempSync(join(scratch, 'homegym-cdk-test-'))
after(() => {
  assert.equal(dirname(tmp), scratch)
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
})
const src = join(tmp, 'backend')
const outdir = join(tmp, 'out')
mkdirSync(src)
const code = 'exports.handler = async () => ({ statusCode: 204 })'
writeFileSync(join(src, 'index.js'), code)
writeFileSync(join(src, 'extra.txt'), 'No empaquetar')
const app = new App({ outdir, autoSynth: false, analyticsReporting: false })
const stack = new AccountStack(app, 'TestAccounts', src)
const assembly = app.synth()
const artifact = assembly.getStackArtifact(stack.artifactId)
const template = Template.fromJSON(artifact.template)
const { Parameters, Outputs } = template.toJSON()

function one(type: string) {
  const entries = Object.entries(template.findResources('AWS::' + type))
  assert.equal(entries.length, 1, type)
  const [id, resource] = entries[0]
  return {
    id, ref: { Ref: id }, arn: { 'Fn::GetAtt': [id, 'Arn'] },
    Properties: resource.Properties, DependsOn: resource.DependsOn, DeletionPolicy: resource.DeletionPolicy,
  }
}
const pool = one('Cognito::UserPool')
const google = one('Cognito::UserPoolIdentityProvider')
const client = one('Cognito::UserPoolClient')
const table = one('DynamoDB::Table')
const fn = one('Lambda::Function')
const api = one('ApiGatewayV2::Api')
const origin = { Ref: 'AppOrigin' }
const redirect = { 'Fn::Join': ['', [origin, '/']] }

test('síntesis local sin consultas de contexto y con un único index.js', () => {
  assert.deepEqual(assembly.manifest.missing ?? [], [])
  assert.equal(artifact.terminationProtection, true)
  const assets = readdirSync(outdir).filter(file => file.startsWith('asset.'))
  assert.equal(assets.length, 1)
  const folder = join(outdir, assets[0])
  assert.deepEqual(readdirSync(folder), ['index.js'])
  assert.equal(readFileSync(join(folder, 'index.js'), 'utf8'), code)
  assert.equal(fn.Properties.Code.S3Key, assets[0].slice('asset.'.length) + '.zip')
})

test('si falta el bundle de la API se interrumpe la síntesis', () => {
  const empty = new App({ autoSynth: false, outdir: join(tmp, 'empty') })
  assert.throws(() => new AccountStack(empty, 'Empty', tmp), /api:build/)
})

test('el propietario comienza sin asignar y solo admite un sub de Cognito', () => {
  assert.equal(Parameters.OwnerSub.NoEcho, true)
  assert.equal(Parameters.OwnerSub.Default, 'UNASSIGNED')
  const allowed = new RegExp(Parameters.OwnerSub.AllowedPattern)
  assert.ok(allowed.test('UNASSIGNED'))
  assert.ok(allowed.test('11111111-1111-4111-8111-111111111111'))
  for (const value of ['', '*', 'Google_123', 'persona@example.test']) assert.ok(!allowed.test(value))
  assert.doesNotMatch(JSON.stringify(Outputs), /OwnerSub|GoogleSecret|client_secret|TABLE_NAME/)
})

test('federación exclusiva de Google con contraseña externa y sin alta nativa', () => {
  assert.deepEqual(pool.Properties.AdminCreateUserConfig, { AllowAdminCreateUserOnly: true })
  assert.equal(pool.Properties.DeletionProtection, 'ACTIVE')
  assert.equal(pool.DeletionPolicy, 'Retain')
  assert.equal(google.Properties.ProviderType, 'Google')
  assert.equal(google.Properties.ProviderName, 'Google')
  assert.deepEqual(google.Properties.UserPoolId, pool.ref)
  assert.deepEqual(google.Properties.AttributeMapping, { email: 'email', email_verified: 'email_verified', name: 'name' })
  assert.deepEqual(google.Properties.ProviderDetails, {
    client_id: { Ref: 'GoogleClientId' }, authorize_scopes: 'openid email profile',
    client_secret: { 'Fn::Join': ['', ['{{resolve:secretsmanager:', { Ref: 'GoogleSecretName' }, ':SecretString:client_secret}}']] },
  })
  assert.equal(Parameters.GoogleSecretName.NoEcho, true)
  assert.ok(!('Default' in Parameters.GoogleSecretName))
  template.resourceCountIs('AWS::SecretsManager::Secret', 0)
  assert.deepEqual(one('Cognito::UserPoolDomain').Properties.UserPoolId, pool.ref)
})

test('cliente público para código y PKCE, con redirecciones idénticas y origen HTTPS exacto', () => {
  const allowed = new RegExp(Parameters.AppOrigin.AllowedPattern)
  assert.ok(allowed.test('https://e2.example.test'))
  for (const value of ['*', 'https://*.example.test', 'http://example.test', 'https://example.test/',
    'https://example.test/cb', 'https://a@b.test', 'https://example.test?x=1', 'https://example.test#x']) {
    assert.ok(!allowed.test(value), value)
  }
  assert.deepEqual(client.DependsOn, [google.id])
  const props = client.Properties
  assert.deepEqual(props.UserPoolId, pool.ref)
  assert.equal(props.GenerateSecret, false)
  assert.equal(props.AllowedOAuthFlowsUserPoolClient, true)
  assert.deepEqual(props.AllowedOAuthFlows, ['code'])
  assert.deepEqual(props.AllowedOAuthScopes, ['openid', 'email', 'profile'])
  assert.deepEqual(props.SupportedIdentityProviders, ['Google'])
  assert.deepEqual(props.ExplicitAuthFlows, ['ALLOW_REFRESH_TOKEN_AUTH'])
  assert.deepEqual(props.CallbackURLs, [redirect])
  assert.deepEqual(props.LogoutURLs, [redirect])
  assert.deepEqual(props.ReadAttributes, ['email', 'email_verified', 'name'])
  assert.deepEqual(props.WriteAttributes, ['email', 'name'])
})

test('tabla de cuentas bajo demanda y permisos limitados a sus transacciones y registros', () => {
  assert.equal(table.Properties.BillingMode, 'PAY_PER_REQUEST')
  assert.equal(table.DeletionPolicy, 'Retain')
  assert.equal(table.Properties.DeletionProtectionEnabled, true)
  assert.deepEqual(table.Properties.KeySchema, [{ AttributeName: 'pk', KeyType: 'HASH' }])
  assert.deepEqual(table.Properties.AttributeDefinitions, [{ AttributeName: 'pk', AttributeType: 'S' }])
  const role = one('IAM::Role')
  assert.deepEqual(fn.Properties.Role, role.arn)
  assert.equal(role.Properties.ManagedPolicyArns, undefined)
  assert.equal(role.Properties.Policies, undefined)
  const policy = one('IAM::Policy').Properties
  assert.deepEqual(policy.Roles, [role.ref])
  assert.deepEqual(policy.PolicyDocument.Statement, [
    { Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Resource: one('Logs::LogGroup').arn, Effect: 'Allow' },
    { Action: 'dynamodb:GetItem', Resource: table.arn, Effect: 'Allow' },
    {
      Action: ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem'],
      Resource: table.arn, Effect: 'Allow',
      Condition: { 'ForAnyValue:StringEquals': { 'dynamodb:EnclosingOperation': ['TransactWriteItems'] } },
    },
  ])
})

test('la función recibe exactamente las seis variables de server/lambda.ts', () => {
  assert.equal(fn.Properties.Runtime, 'nodejs24.x')
  assert.equal(fn.Properties.Handler, 'index.handler')
  assert.deepEqual(fn.Properties.Environment.Variables, {
    TABLE_NAME: table.ref, USER_POOL_ID: pool.ref, CLIENT_ID: client.ref,
    OWNER_SUB: { Ref: 'OwnerSub' }, APP_ORIGIN: origin, ALLOW_TEENS: 'false',
  })
})

test('API HTTP con solo POST /account, CORS estricto y autenticación en Lambda', () => {
  assert.equal(api.Properties.ProtocolType, 'HTTP')
  assert.deepEqual(api.Properties.CorsConfiguration, {
    AllowCredentials: false, AllowHeaders: ['authorization', 'content-type'],
    AllowMethods: ['POST'], AllowOrigins: [origin],
  })
  const integration = one('ApiGatewayV2::Integration')
  assert.deepEqual(integration.Properties, {
    ApiId: api.ref, IntegrationType: 'AWS_PROXY', IntegrationUri: fn.arn, PayloadFormatVersion: '2.0',
  })
  assert.deepEqual(one('ApiGatewayV2::Route').Properties, {
    ApiId: api.ref, AuthorizationType: 'NONE', RouteKey: 'POST /account',
    Target: { 'Fn::Join': ['', ['integrations/', integration.ref]] },
  })
  template.resourceCountIs('AWS::ApiGatewayV2::Authorizer', 0)
  template.resourceCountIs('AWS::Lambda::Url', 0)
  const permission = one('Lambda::Permission').Properties
  assert.equal(permission.Principal, 'apigateway.amazonaws.com')
  assert.deepEqual(permission.FunctionName, fn.arn)
  assert.deepEqual(permission.SourceArn['Fn::Join'][1].slice(-2), [api.ref, '/$default/POST/account'])
})

test('salidas públicas para el cliente web y el retorno de Google', () => {
  assert.deepEqual(Object.keys(Outputs).sort(), ['AccountEndpoint', 'AppOriginUrl', 'ClientId',
    'CognitoDomain', 'CognitoIssuer', 'GoogleCallback', 'RedirectUri', 'UserPoolId'])
  assert.deepEqual(Outputs.ClientId.Value, client.ref)
  assert.deepEqual(Outputs.CognitoIssuer.Value, { 'Fn::GetAtt': [pool.id, 'ProviderURL'] })
  assert.deepEqual(Outputs.RedirectUri.Value, redirect)
  assert.deepEqual(Outputs.AccountEndpoint.Value['Fn::Join'][1], [{ 'Fn::GetAtt': [api.id, 'ApiEndpoint'] }, '/account'])
  assert.ok(Outputs.GoogleCallback.Value['Fn::Join'][1].at(-1).endsWith('/oauth2/idpresponse'))
})
