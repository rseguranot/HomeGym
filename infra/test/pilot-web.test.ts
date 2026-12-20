import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { App } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { PilotWebStack } from '../pilot-web.js'

const account = '000000000000'
const app = new App({ autoSynth: false, analyticsReporting: false })
const stack = new PilotWebStack(app, account, 'us-east-1')
const template = Template.fromStack(stack)
const resourceId = (type: string) => template.getResourceId('AWS::' + type, {})

test('el piloto requiere un destino explícito y sintetiza una sola pila independiente', () => {
  for (const [target, region] of [[undefined, 'us-east-1'], [account, undefined], ['incorrecta', 'us-east-1'],
    [account, 'us-east-99'], [account, 'us-gov-west-1']]) {
    assert.throws(() => new PilotWebStack(new App(), target, region), /cuenta y región/)
  }
  assert.equal(stack.terminationProtection, true)
  const assembly = app.synth()
  assert.deepEqual(assembly.stacks.map(item => item.stackName), ['HomeGymPilotWeb'])
  assert.equal(assembly.stacks[0].environment.name, `aws://${account}/us-east-1`)
  assert.equal(assembly.stacks[0].dependencies.filter(item => item.manifest.type === 'aws:cloudformation:stack').length, 0)
  assert.equal(template.toJSON().Parameters?.BootstrapVersion, undefined)
  const types = Object.values<{ Type: string }>(template.toJSON().Resources).map(resource => resource.Type).sort()
  assert.deepEqual(types, [
    'AWS::CloudFront::Distribution', 'AWS::CloudFront::Function', 'AWS::CloudFront::OriginAccessControl',
    'AWS::CloudFront::ResponseHeadersPolicy', 'AWS::S3::Bucket', 'AWS::S3::BucketPolicy',
  ])
  template.hasOutput('PilotOrigin', { Value: { 'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [resourceId('CloudFront::Distribution'), 'DomainName'] }]] } })
  template.hasOutput('PilotSiteBucket', { Value: { Ref: resourceId('S3::Bucket') } })
})

test('CloudFront solo puede leer el prefijo del sitio desde la distribución del piloto', () => {
  const bucket = resourceId('S3::Bucket')
  const site = resourceId('CloudFront::Distribution')
  template.hasResource('AWS::S3::Bucket', {
    DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain',
    Properties: {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true,
      },
      OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
      BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] },
      VersioningConfiguration: { Status: 'Enabled' }, WebsiteConfiguration: Match.absent(),
    },
  })
  const policy = template.toJSON().Resources[resourceId('S3::BucketPolicy')].Properties.PolicyDocument.Statement
  assert.equal(policy.length, 2)
  assert.deepEqual(policy.find((statement: { Sid?: string }) => statement.Sid === 'ReadPilotSite'), {
    Sid: 'ReadPilotSite', Effect: 'Allow', Action: 's3:GetObject', Principal: { Service: 'cloudfront.amazonaws.com' },
    Resource: { 'Fn::Join': ['', [{ 'Fn::GetAtt': [bucket, 'Arn'] }, '/site/*']] },
    Condition: { StringEquals: { 'AWS:SourceArn': { 'Fn::Join': ['', [
      'arn:', { Ref: 'AWS::Partition' }, `:cloudfront::${account}:distribution/`, { Ref: site },
    ]] } } },
  })
  assert.deepEqual(policy.find((statement: { Effect: string }) => statement.Effect === 'Deny').Condition,
    { Bool: { 'aws:SecureTransport': 'false' } })
  template.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
    OriginAccessControlConfig: { SigningBehavior: 'always', SigningProtocol: 'sigv4', OriginAccessControlOriginType: 's3' },
  })
  template.hasResourceProperties('AWS::CloudFront::Distribution', { DistributionConfig: {
    Origins: [{ Id: 'PilotStaticSite', OriginPath: '/site', DomainName: { 'Fn::GetAtt': [bucket, 'RegionalDomainName'] },
      OriginAccessControlId: { 'Fn::GetAtt': [resourceId('CloudFront::OriginAccessControl'), 'Id'] },
      S3OriginConfig: { OriginAccessIdentity: '' } }],
    DefaultCacheBehavior: {
      AllowedMethods: ['GET', 'HEAD'], CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
      ViewerProtocolPolicy: 'https-only', OriginRequestPolicyId: Match.absent(),
      FunctionAssociations: [{ EventType: 'viewer-request',
        FunctionARN: { 'Fn::GetAtt': [resourceId('CloudFront::Function'), 'FunctionARN'] } }],
    },
    CacheBehaviors: Match.absent(), CustomErrorResponses: Match.absent(), Logging: Match.absent(),
  } })
  template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', { ResponseHeadersPolicyConfig: {
    SecurityHeadersConfig: { FrameOptions: { FrameOption: 'DENY', Override: true },
      ReferrerPolicy: { ReferrerPolicy: 'no-referrer', Override: true } },
  } })
})

test('la función sirve la raíz del retorno OAuth sin enviar sus valores al bucket', () => {
  const code = template.toJSON().Resources[resourceId('CloudFront::Function')].Properties.FunctionCode
  const handler = runInNewContext(code + '\nhandler')
  function request(uri: string, method = 'GET') {
    return { request: { uri, method, headers: { authorization: { value: 'ficticio' }, referer: { value: '/?code=codigo' } },
      querystring: { code: { value: 'codigo' }, state: { value: 'estado' } }, cookies: { session: { value: 'ficticia' } } } }
  }
  const callback = handler(request('/'))
  assert.equal(callback.uri, '/index.html')
  for (const key of ['headers', 'querystring', 'cookies']) assert.equal(Object.keys(callback[key]).length, 0)
  for (const file of ['/index.html', '/manifest.webmanifest', '/hg.svg', '/assets/AccountApp-Ab_9.js',
    '/assets/index-Ab_9.css', '/assets/manrope-latin-Ab_9.woff2', '/media/icon-192.png', '/media/plato-60.webp',
    '/media/q-frutas-1.webp', '/media/sentadilla-secuencia-leo-2.webp']) {
    assert.equal(handler(request(file, 'HEAD')).uri, file)
  }
  for (const file of ['/simulador/', '/instalar/', '/sw.js', '/account', '/account/progress-photos',
    '/coach', '/updates/android.json', '/updates/android-debug.json', '/private/a.js', '/site/index.html', '/assets/a.js.map',
    '/assets/../index.html', '/%69ndex.html', '//index.html', '/media/foto-real.webp']) {
    assert.equal(handler(request(file)).statusCode, 404, file)
  }
  assert.equal(handler(request('/', 'POST')).statusCode, 405)
})

const announcement = { version: '0.15.0', url: 'https://d123pilot.cloudfront.net/', sha256: 'AB'.repeat(32) }

test('el anuncio habilitado responde solo en la ruta y el dominio del piloto', () => {
  const enabled = Template.fromStack(new PilotWebStack(new App(), account, 'us-east-1', announcement))
  const id = resourceId('CloudFront::Function')
  const before = template.toJSON().Resources
  const after = enabled.toJSON().Resources
  const code = after[id].Properties.FunctionCode
  after[id].Properties.FunctionCode = before[id].Properties.FunctionCode
  assert.deepEqual(after, before)

  const handler = runInNewContext(code + '\nhandler')
  const request = { method: 'GET', uri: '/updates/android.json',
    headers: { host: { value: 'd123pilot.cloudfront.net' }, origin: { value: 'https://localhost' } } }
  const response = handler({ request })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(JSON.parse(response.body), { ...announcement, sha256: announcement.sha256.toLowerCase() })
  assert.equal(response.headers['content-type'].value, 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'].value, 'no-store')
  assert.equal(response.headers['access-control-allow-origin'].value, 'https://localhost')
  assert.equal(response.headers['access-control-allow-credentials'], undefined)
  const head = handler({ request: { ...request, method: 'HEAD' } })
  assert.equal(head.statusCode, 200)
  assert.equal(head.body, undefined)
  assert.equal(handler({ request: { ...request, method: 'POST' } }).statusCode, 405)
  assert.equal(handler({ request: { ...request, headers: {} } }).statusCode, 404)
  assert.equal(handler({ request: { ...request, headers: { host: { value: 'd456other.cloudfront.net' } } } }).statusCode, 404)
  for (const uri of ['/updates/android-debug.json', '/updates/android.json/', '/updates/%61ndroid.json',
    '/account/android-download', '/releases/HomeGym-0.15.0.apk']) {
    assert.equal(handler({ request: { ...request, uri } }).statusCode, 404, uri)
  }
})

test('rechaza anuncios con direcciones ajenas al portal o datos adicionales de la entrega', () => {
  for (const value of [null, {}, { ...announcement, token: 'ficticio' }, { ...announcement, version: '0.015.0' },
    { ...announcement, version: '0.15.0\n' }, { ...announcement, sha256: 'AB'.repeat(32) + '\n' },
    { ...announcement, sha256: 'AB'.repeat(31) }, ...[
      'http://d123pilot.cloudfront.net/', 'https://d123pilot.cloudfront.net', 'https://d123pilot.cloudfront.net/?token=ficticio',
      'https://d123pilot.cloudfront.net/#ficticio', 'https://d123pilot.cloudfront.net/HomeGym.apk',
      'https://d123pilot.cloudfront.net:443/', 'https://usuario@d123pilot.cloudfront.net/', 'https://docs.example.test/',
    ].map(url => ({ ...announcement, url }))]) {
    assert.throws(() => new PilotWebStack(new App(), account, 'us-east-1', value), /anuncio de Android/)
  }
})
