import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { pilotDestination, pilotFiles, uploadPilot } from '../../scripts/publish-pilot.mjs'

const account = '000000000000'
const region = 'us-east-1'
const bucket = 'homegympilotweb-pilotsite-test123'
const id = 'ETEST123'
const functionName = 'HomeGymPilotWebStaticRoutes'
const functionArn = `arn:aws:cloudfront::${account}:function/${functionName}`
const originAccessId = 'ETESTOAC'
const headersId = '00000000-0000-4000-8000-000000000001'
const domain = 'dsynthetic.cloudfront.net'
const origin = 'https://' + domain
const output = (OutputKey: string, OutputValue: string) => ({ OutputKey, OutputValue })
const poolId = 'us-east-1_Synthetic'
const clientId = 'clienteficticio'
const prefix = 'homegym-synthetic'
const login = `https://${prefix}.auth.${region}.amazoncognito.com`
const redirect = origin + '/'
const accountRows = [output('AppOriginUrl', origin), output('UserPoolId', poolId), output('ClientId', clientId),
  output('CognitoDomain', login), output('RedirectUri', redirect), output('GoogleCallback', login + '/oauth2/idpresponse')]
const stack = (name: string) => ({ StackName: name, StackStatus: 'CREATE_COMPLETE',
  StackId: `arn:aws:cloudformation:${region}:${account}:stack/${name}/synthetic`,
  Outputs: name === 'HomeGymAccounts' ? structuredClone(accountRows) : [output('PilotOrigin', origin), output('PilotSiteBucket', bucket)],
})

function fixture() {
  const site = stack('HomeGymPilotWeb')
  const accounts = stack('HomeGymAccounts')
  const identity = { Account: account }
  const resources = { StackResourceSummaries: [
    { ResourceType: 'AWS::S3::Bucket', PhysicalResourceId: bucket },
    { ResourceType: 'AWS::CloudFront::Distribution', PhysicalResourceId: id },
    { ResourceType: 'AWS::CloudFront::Function', PhysicalResourceId: functionName },
    { ResourceType: 'AWS::CloudFront::OriginAccessControl', PhysicalResourceId: originAccessId },
    { ResourceType: 'AWS::CloudFront::ResponseHeadersPolicy', PhysicalResourceId: headersId },
  ] }
  const block = { PublicAccessBlockConfiguration: {
    BlockPublicAcls: true, IgnorePublicAcls: true, RestrictPublicBuckets: true, BlockPublicPolicy: true,
  } }
  const edge = { Distribution: { ARN: `arn:aws:cloudfront::${account}:distribution/${id}`, Status: 'Deployed', DomainName: domain,
    DistributionConfig: {
      Enabled: true, CacheBehaviors: { Quantity: 0 },
      DefaultCacheBehavior: {
        TargetOriginId: 'site', ViewerProtocolPolicy: 'https-only', AllowedMethods: { Items: ['HEAD', 'GET'] },
        CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
        OriginRequestPolicyId: '',
        RealtimeLogConfigArn: '',
        ResponseHeadersPolicyId: headersId,
        LambdaFunctionAssociations: { Quantity: 0, Items: [] },
        FunctionAssociations: { Quantity: 1, Items: [{ EventType: 'viewer-request', FunctionARN: functionArn }] },
      },
      Logging: { Enabled: false },
      CustomErrorResponses: { Quantity: 0 },
      Origins: { Items: [{ DomainName: `${bucket}.s3.${region}.amazonaws.com`, OriginPath: '/site',
        OriginAccessControlId: originAccessId, Id: 'site', S3OriginConfig: { OriginAccessIdentity: '' } }] },
    },
  } }
  const gate = { FunctionSummary: { Name: functionName,
    FunctionMetadata: { FunctionARN: functionArn, Stage: 'LIVE' },
  } }
  const access = { OriginAccessControl: { Id: originAccessId, OriginAccessControlConfig: {
    SigningBehavior: 'always', SigningProtocol: 'sigv4', OriginAccessControlOriginType: 's3',
  } } }
  const headers = { ResponseHeadersPolicy: { Id: headersId, ResponseHeadersPolicyConfig: { SecurityHeadersConfig: {
    ContentTypeOptions: { Override: true },
    FrameOptions: { Override: true, FrameOption: 'DENY' },
    ReferrerPolicy: { Override: true, ReferrerPolicy: 'no-referrer' },
  } } } }
  const loginDomain = { DomainDescription: { AWSAccountId: account, UserPoolId: poolId, Domain: prefix, Status: 'ACTIVE' } }
  const pool = { Id: poolId, Arn: `arn:aws:cognito-idp:${region}:${account}:userpool/${poolId}`, Domain: prefix, AdminOnly: true }
  const google = [{ Name: 'Google', Type: 'Google' }]
  const client = { UserPoolId: poolId, ClientId: clientId, HasSecret: false, OAuthEnabled: true,
    Flows: ['code'], Scopes: ['email', 'openid', 'profile'], Providers: ['Google'], AuthFlows: ['ALLOW_REFRESH_TOKEN_AUTH'],
    Callbacks: [redirect], Logout: [redirect], Read: ['email', 'name', 'email_verified'], Write: ['email', 'name'],
    DefaultRedirect: null as string | null, Revocation: true, ExistenceErrors: 'ENABLED' }
  const aws = vi.fn(async (_service: string, command: string, ...args: string[]) => {
    switch (command) {
      case 'get-caller-identity': return identity
      case 'describe-stacks': return { Stacks: [args[1] === site.StackName ? site : accounts] }
      case 'list-stack-resources': expect(args).toEqual(['--stack-name', site.StackId]); return resources
      case 'get-distribution': expect(args).toEqual(['--id', id]); return edge
      case 'describe-function': expect(args).toEqual(['--name', functionName, '--stage', 'LIVE']); return gate
      case 'get-origin-access-control': expect(args).toEqual(['--id', originAccessId]); return access
      case 'get-response-headers-policy': expect(args).toEqual(['--id', headersId]); return headers
      case 'get-public-access-block':
        expect(args).toEqual(['--bucket', bucket, '--expected-bucket-owner', account]); return block
      case 'describe-user-pool-domain':
        expect(args).toEqual(['--domain', prefix]); return loginDomain
      case 'describe-user-pool':
        expect(args.slice(0, 3)).toEqual(['--user-pool-id', poolId, '--query']); return pool
      case 'describe-user-pool-client':
        expect(args.slice(0, 5)).toEqual(['--user-pool-id', poolId, '--client-id', clientId, '--query'])
        expect(args[5]).toContain('HasSecret:ClientSecret != `null`')
        expect(args[5].match(/ClientSecret/g)).toHaveLength(1)
        return client
      case 'list-identity-providers':
        expect(args).toEqual(['--user-pool-id', poolId, '--query', 'Providers[].{Name:ProviderName,Type:ProviderType}']); return google
      default: throw new Error('Operación inesperada')
    }
  })
  const config = edge.Distribution.DistributionConfig
  return { aws, site, accounts, identity, resources, block, edge, config, behavior: config.DefaultCacheBehavior,
    gate, access, headers, client, loginDomain, pool, google }
}

describe('Destino del frontend del piloto', () => {
  it('coteja la cuenta, ambas pilas y el bucket privado por medio de lecturas', async () => {
    const f = fixture()
    await expect(pilotDestination(f.aws, account, region)).resolves.toEqual({ bucket, pilotOrigin: origin, rows: accountRows })
    expect(f.aws.mock.calls.every(([, operation]) => /^(get-|list-|describe-)/.test(operation))).toBe(true)
    expect(f.aws.mock.calls.map(([, operation]) => operation)).toContain('describe-function')
    expect(f.aws.mock.calls.filter(([service]) => service === 'cognito-idp').map(([, operation]) => operation)).toEqual([
      'describe-user-pool-client', 'describe-user-pool-domain', 'describe-user-pool', 'list-identity-providers',
    ])
  })

  it('rechaza la identidad ajena antes de consultar los recursos', async () => {
    const f = fixture()
    f.identity.Account = '111111111111'
    await expect(pilotDestination(f.aws, account, region)).rejects.toThrow('perfil personal')
    expect(f.aws).toHaveBeenCalledTimes(1)
  })

  it.each([
    (f: ReturnType<typeof fixture>) => { f.site.StackStatus = 'UPDATE_IN_PROGRESS' },
    (f: ReturnType<typeof fixture>) => { f.site.Outputs[1].OutputValue = 'homegym-simulador-web-123' },
    (f: ReturnType<typeof fixture>) => { f.resources.StackResourceSummaries[0].PhysicalResourceId = bucket + '-otro' },
    (f: ReturnType<typeof fixture>) => { f.edge.Distribution.DomainName = 'otra.cloudfront.net' },
    (f: ReturnType<typeof fixture>) => { f.edge.Distribution.DistributionConfig.Origins.Items[0].OriginPath = '/otra' },
    (f: ReturnType<typeof fixture>) => { f.block.PublicAccessBlockConfiguration.BlockPublicPolicy = false },
    (f: ReturnType<typeof fixture>) => { f.behavior.FunctionAssociations.Items = [] },
    (f: ReturnType<typeof fixture>) => { f.behavior.FunctionAssociations.Items[0].EventType = 'viewer-response' },
    (f: ReturnType<typeof fixture>) => { f.behavior.FunctionAssociations.Items[0].FunctionARN += '-otra' },
    (f: ReturnType<typeof fixture>) => { f.behavior.CachePolicyId = 'otra' },
    (f: ReturnType<typeof fixture>) => { f.behavior.OriginRequestPolicyId = 'otra' },
    (f: ReturnType<typeof fixture>) => { f.behavior.LambdaFunctionAssociations.Quantity = 1 },
    (f: ReturnType<typeof fixture>) => { f.behavior.ResponseHeadersPolicyId = 'otra' },
    (f: ReturnType<typeof fixture>) => { f.behavior.RealtimeLogConfigArn = 'otro' },
    (f: ReturnType<typeof fixture>) => { f.config.Logging.Enabled = true },
    (f: ReturnType<typeof fixture>) => { f.config.CustomErrorResponses.Quantity = 1 },
    (f: ReturnType<typeof fixture>) => { f.config.Origins.Items[0].OriginAccessControlId = 'otro' },
  ])('rechaza cambios en el destino o su configuración', async change => {
    const f = fixture()
    change(f)
    await expect(pilotDestination(f.aws, account, region)).rejects.toThrow(/pila|salidas|distribución/)
  })

  it.each([
    (f: ReturnType<typeof fixture>) => { f.gate.FunctionSummary.FunctionMetadata.Stage = 'DEVELOPMENT' },
    (f: ReturnType<typeof fixture>) => { f.access.OriginAccessControl.OriginAccessControlConfig.SigningBehavior = 'never' },
    (f: ReturnType<typeof fixture>) => {
      f.headers.ResponseHeadersPolicy.ResponseHeadersPolicyConfig.SecurityHeadersConfig.ReferrerPolicy.Override = false
    },
  ])('comprueba también los metadatos de la función y las políticas asociadas', async change => {
    const f = fixture()
    change(f)
    await expect(pilotDestination(f.aws, account, region)).rejects.toThrow(/función|política/)
  })

  it('rechaza una salida de cliente repetida antes de consultar Cognito', async () => {
    const f = fixture()
    f.accounts.Outputs.push(output('ClientId', 'otrocliente'))
    await expect(pilotDestination(f.aws, account, region)).rejects.toThrow('ClientId')
    expect(f.aws.mock.calls.some(([service]) => service === 'cognito-idp')).toBe(false)
  })

  it.each([
    (f: ReturnType<typeof fixture>) => { f.client.HasSecret = true },
    (f: ReturnType<typeof fixture>) => { f.client.ClientId = 'otrocliente' },
    (f: ReturnType<typeof fixture>) => { f.client.OAuthEnabled = false },
    (f: ReturnType<typeof fixture>) => { f.client.Flows.push('implicit') },
    (f: ReturnType<typeof fixture>) => { f.client.Scopes = ['profile', 'openid', 'openid'] },
    (f: ReturnType<typeof fixture>) => { f.client.Providers.push('COGNITO') },
    (f: ReturnType<typeof fixture>) => { f.client.AuthFlows.push('ALLOW_USER_PASSWORD_AUTH') },
    (f: ReturnType<typeof fixture>) => { f.client.Callbacks.push('https://otra.example.test/') },
    (f: ReturnType<typeof fixture>) => { f.client.Logout = ['https://otra.example.test/'] },
    (f: ReturnType<typeof fixture>) => { f.client.Read = ['name', 'email'] },
    (f: ReturnType<typeof fixture>) => { f.client.Write.push('email_verified') },
    (f: ReturnType<typeof fixture>) => { f.client.DefaultRedirect = origin + '/otra' },
    (f: ReturnType<typeof fixture>) => { f.client.Revocation = false },
    (f: ReturnType<typeof fixture>) => { f.client.ExistenceErrors = 'LEGACY' },
    (f: ReturnType<typeof fixture>) => { f.loginDomain.DomainDescription.Status = 'CREATING' },
    (f: ReturnType<typeof fixture>) => { f.loginDomain.DomainDescription.AWSAccountId = '111111111111' },
    (f: ReturnType<typeof fixture>) => { f.loginDomain.DomainDescription.UserPoolId = 'us-east-1_Other' },
    (f: ReturnType<typeof fixture>) => { f.pool.Arn = f.pool.Arn.replace(account, '111111111111') },
    (f: ReturnType<typeof fixture>) => { f.pool.AdminOnly = false },
    (f: ReturnType<typeof fixture>) => { f.google.length = 0 },
    (f: ReturnType<typeof fixture>) => { f.google.push({ Name: 'Ajeno', Type: 'OIDC' }) },
  ])('rechaza diferencias en el cliente público, el pool, el dominio y la federación', async change => {
    const f = fixture()
    change(f)
    await expect(pilotDestination(f.aws, account, region)).rejects.toThrow('Cognito')
  })
})

describe('Publicación del build del piloto', () => {
  async function withBuild(run: (directory: string) => Promise<void>) {
    const temp = resolve(tmpdir())
    const directory = await mkdtemp(join(temp, 'homegym-pilot-test-'))
    try {
      await mkdir(join(directory, 'assets'))
      await writeFile(join(directory, 'index.html'), '<script type="module" src="/assets/index-test.js"></script>')
      await writeFile(join(directory, 'assets/index-test.js'), 'export const synthetic = true')
      await run(directory)
    } finally {
      if (dirname(directory) === temp) await rm(directory, { recursive: true, force: true })
    }
  }

  it('sube cada objeto con propietario y huella fijados y deja el HTML para el final', () => withBuild(async directory => {
    const { files, entry } = await pilotFiles(directory)
    expect(entry).toBe('assets/index-test.js')
    const aws = vi.fn(async (_service, _command, ...args: string[]) => ({ ChecksumSHA256: args.at(-1) }))
    await uploadPilot(aws, { bucket, account }, files)
    expect(aws.mock.calls.map(call => call[call.indexOf('--key') + 1])).toEqual(['site/assets/index-test.js', 'site/index.html'])
    for (const call of aws.mock.calls) {
      expect(call.slice(0, 6)).toEqual(['s3api', 'put-object', '--bucket', bucket, '--expected-bucket-owner', account])
      expect(call).toContain('no-store')
    }
    expect(aws.mock.calls[0]).toContain('text/javascript; charset=utf-8')
    expect(aws.mock.calls[1]).toContain('text/html; charset=utf-8')
  }))

  it('mantiene el HTML anterior si falla un archivo o no coincide su huella', () => withBuild(async directory => {
    const { files } = await pilotFiles(directory)
    for (const aws of [vi.fn().mockResolvedValue({ ChecksumSHA256: 'otra' }), vi.fn().mockRejectedValue(new Error('carga fallida'))]) {
      await expect(uploadPilot(aws, { bucket, account }, files)).rejects.toThrow(/huella|carga fallida/)
      expect(aws).toHaveBeenCalledOnce()
      const call = aws.mock.calls[0]
      expect(call[call.indexOf('--key') + 1]).toBe('site/assets/index-test.js')
    }
  }))

  it('rechaza artefactos del simulador y entradas ausentes antes de cualquier carga', () => withBuild(async directory => {
    await writeFile(join(directory, 'index.html'), '<script type="module" src="/assets/ausente.js"></script>')
    await expect(pilotFiles(directory)).rejects.toThrow('módulo de entrada')
    await mkdir(join(directory, 'instalar'))
    await writeFile(join(directory, 'instalar/sw.js'), '')
    await expect(pilotFiles(directory)).rejects.toThrow('fuera del sitio')
  }))
})
