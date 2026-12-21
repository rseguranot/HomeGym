import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build, loadEnv } from 'vite'
import { verifyPilotLive } from './pilot-outputs.mjs'
import { pilotStaticPath } from './pilot-static.mjs'

const execute = promisify(execFile)
const siteStack = 'HomeGymPilotWeb'
const accountsStack = 'HomeGymAccounts'
const cachingDisabled = '4135ea2d-6df8-44a3-9df3-4b5a84be39ad'
const supported = new Set(['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE'])
const contentType = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json',
}
const sha = bytes => createHash('sha256').update(bytes).digest('base64')

function stackOutput(stack, name) {
  const [match, extra] = (stack.Outputs ?? []).filter(row => row.OutputKey === name)
  if (!match || extra || typeof match.OutputValue !== 'string') throw new Error('Salida inválida de la pila: ' + name + '.')
  return match.OutputValue
}

function hasExactly(values, ...expected) {
  return Array.isArray(values) && values.length === expected.length && expected.every(value => values.includes(value))
}

function resourceId(resources, type, select = () => true) {
  const [entry, extra] = resources.filter(row => row.ResourceType === 'AWS::' + type && select(row))
  if (!extra && typeof entry?.PhysicalResourceId === 'string') return entry.PhysicalResourceId
}

async function verifyAccountApi(aws, stack, account, region, pilotOrigin) {
  const endpoint = stackOutput(stack, 'AccountEndpoint')
  const [, apiId, apiRegion] = /^https:\/\/([a-z0-9]+)\.execute-api\.([a-z0-9-]+)\.amazonaws\.com\/account$/.exec(endpoint) ?? []
  const { StackResourceSummaries: resources = [] } = await aws('cloudformation', 'list-stack-resources', '--stack-name', stack.StackId)
  const integrationId = resourceId(resources, 'ApiGatewayV2::Integration')
  const handler = resourceId(resources, 'Lambda::Function', row => /^AccountHandler(?:[A-F0-9]{8})?$/.test(row.LogicalResourceId))
  const table = resourceId(resources, 'DynamoDB::Table')
  if (!apiId || apiRegion !== region || resourceId(resources, 'ApiGatewayV2::Api') !== apiId ||
      !/^[a-z0-9]+$/.test(integrationId ?? '') || !/^[A-Za-z0-9_-]{1,64}$/.test(handler ?? '') || !table) {
    throw new Error('El endpoint o los recursos de la API de cuentas no corresponden a su pila.')
  }

  const arn = `arn:aws:lambda:${region}:${account}:function:${handler}`
  const [api, routeList, integrationList, stageList, lambda] = await Promise.all([
    aws('apigatewayv2', 'get-api', '--api-id', apiId),
    aws('apigatewayv2', 'get-routes', '--api-id', apiId),
    aws('apigatewayv2', 'get-integrations', '--api-id', apiId),
    aws('apigatewayv2', 'get-stages', '--api-id', apiId),
    aws('lambda', 'get-function-configuration', '--function-name', arn, '--query',
      '{FunctionArn:FunctionArn,State:State,LastUpdateStatus:LastUpdateStatus,Handler:Handler,' +
      'AppOrigin:Environment.Variables.APP_ORIGIN,Pool:Environment.Variables.USER_POOL_ID,' +
      'Client:Environment.Variables.CLIENT_ID,Table:Environment.Variables.TABLE_NAME,' +
      'Teens:Environment.Variables.ALLOW_TEENS,Recovery:Environment.Variables.ALLOW_CROSS_ACCOUNT_RECOVERY}'),
  ])

  const cors = api?.CorsConfiguration
  if (api?.ApiId !== apiId || api.ApiEndpoint + '/account' !== endpoint || api.ProtocolType !== 'HTTP' ||
      api.DisableExecuteApiEndpoint === true || !hasExactly(cors?.AllowOrigins, pilotOrigin) ||
      !hasExactly(cors.AllowMethods, 'POST') || !hasExactly(cors.AllowHeaders?.map(header => header.toLowerCase()), 'authorization', 'content-type') ||
      (cors.AllowCredentials != null && cors.AllowCredentials !== false)) {
    throw new Error('La API de cuentas o su CORS difieren del origen previsto del piloto.')
  }

  const routes = routeList?.Items ?? []
  const keys = routes.map(route => route.RouteKey)
  if (routeList?.NextToken || (!hasExactly(keys, 'POST /account') && !hasExactly(keys, 'POST /account', 'POST /account/android-download')) ||
      routes.some(route => route.Target !== 'integrations/' + integrationId || route.AuthorizationType !== 'NONE' || route.AuthorizerId)) {
    throw new Error('Las rutas de la API de cuentas difieren del contrato del piloto.')
  }
  const [integration, extra] = integrationList?.Items ?? []
  if (integrationList?.NextToken || extra || integration?.IntegrationId !== integrationId || integration.IntegrationType !== 'AWS_PROXY' ||
      integration.PayloadFormatVersion !== '2.0' || (integration.IntegrationMethod && integration.IntegrationMethod !== 'POST') ||
      ![arn, `arn:aws:apigateway:${region}:lambda:path/2015-03-31/functions/${arn}/invocations`].includes(integration.IntegrationUri) ||
      integration.CredentialsArn || integration.IntegrationSubtype || Object.keys(integration.RequestParameters ?? {}).length ||
      Object.keys(integration.ResponseParameters ?? {}).length) {
    throw new Error('La integración de la API de cuentas no corresponde a la Lambda de la pila.')
  }
  const [stage, anotherStage] = stageList?.Items ?? []
  if (stageList?.NextToken || anotherStage || stage?.StageName !== '$default' || stage.AutoDeploy !== true ||
      stage.AccessLogSettings || stage.DefaultRouteSettings?.DataTraceEnabled ||
      Object.values(stage.RouteSettings ?? {}).some(settings => settings.DataTraceEnabled)) {
    throw new Error('La etapa publicada de la API de cuentas difiere del contrato del piloto.')
  }

  if (lambda?.FunctionArn !== arn || lambda.State !== 'Active' || lambda.LastUpdateStatus !== 'Successful' ||
      lambda.Handler !== 'index.handler' || lambda.AppOrigin !== pilotOrigin || lambda.Pool !== stackOutput(stack, 'UserPoolId') ||
      lambda.Client !== stackOutput(stack, 'ClientId') || lambda.Table !== table || lambda.Teens !== 'false' || lambda.Recovery === 'true') {
    throw new Error('La configuración de la Lambda de cuentas difiere del piloto previsto.')
  }
}

async function verifyCognito(aws, stack, account, region, pilotOrigin) {
  const poolId = stackOutput(stack, 'UserPoolId')
  const clientId = stackOutput(stack, 'ClientId')
  const domainUrl = stackOutput(stack, 'CognitoDomain')
  const suffix = `.auth.${region}.amazoncognito.com`
  const prefix = domainUrl.endsWith(suffix) ? domainUrl.slice('https://'.length, -suffix.length) : ''
  const redirect = pilotOrigin + '/'
  if (!poolId.startsWith(region + '_') || !/^[\w-]+_[A-Za-z0-9]+$/.test(poolId) || poolId.length > 55 ||
      !/^[\w+]{1,128}$/.test(clientId) || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(prefix) ||
      domainUrl !== `https://${prefix}${suffix}` || stackOutput(stack, 'AppOriginUrl') !== pilotOrigin ||
      stackOutput(stack, 'RedirectUri') !== redirect || stackOutput(stack, 'GoogleCallback') !== domainUrl + '/oauth2/idpresponse') {
    throw new Error('Las salidas de Cognito del piloto no corresponden al origen y región comprobados.')
  }

  // La CLI proyecta el indicador del secreto sin incluir su valor en la salida.
  const [client, { DomainDescription: domain }, pool, google] = await Promise.all([
    aws('cognito-idp', 'describe-user-pool-client', '--user-pool-id', poolId, '--client-id', clientId, '--query',
      'UserPoolClient.{UserPoolId:UserPoolId,ClientId:ClientId,HasSecret:ClientSecret != `null`,' +
      'OAuthEnabled:AllowedOAuthFlowsUserPoolClient,Flows:AllowedOAuthFlows,Scopes:AllowedOAuthScopes,' +
      'Providers:SupportedIdentityProviders,AuthFlows:ExplicitAuthFlows,Callbacks:CallbackURLs,Logout:LogoutURLs,' +
      'Read:ReadAttributes,Write:WriteAttributes,' +
      'DefaultRedirect:DefaultRedirectURI,Revocation:EnableTokenRevocation,ExistenceErrors:PreventUserExistenceErrors}'),
    aws('cognito-idp', 'describe-user-pool-domain', '--domain', prefix),
    aws('cognito-idp', 'describe-user-pool', '--user-pool-id', poolId, '--query',
      'UserPool.{Id:Id,Arn:Arn,Domain:Domain,AdminOnly:AdminCreateUserConfig.AllowAdminCreateUserOnly}'),
    aws('cognito-idp', 'list-identity-providers', '--user-pool-id', poolId, '--query', 'Providers[].{Name:ProviderName,Type:ProviderType}'),
  ])

  if (domain?.AWSAccountId !== account || domain.UserPoolId !== poolId || domain.Domain !== prefix || domain.Status !== 'ACTIVE' ||
      pool?.Id !== poolId || pool.Arn !== `arn:aws:cognito-idp:${region}:${account}:userpool/${poolId}` ||
      pool.Domain !== prefix || pool.AdminOnly !== true || !Array.isArray(google) || google.length !== 1 ||
      google[0]?.Name !== 'Google' || google[0].Type !== 'Google') {
    throw new Error('El dominio, el pool o el proveedor de Google de Cognito difieren del piloto previsto.')
  }
  if (client?.UserPoolId !== poolId || client.ClientId !== clientId || client.HasSecret !== false ||
      client.OAuthEnabled !== true || !hasExactly(client.Flows, 'code') || !hasExactly(client.Scopes, 'openid', 'email', 'profile') ||
      !hasExactly(client.Providers, 'Google') || !hasExactly(client.AuthFlows, 'ALLOW_REFRESH_TOKEN_AUTH') ||
      !hasExactly(client.Callbacks, redirect) || !hasExactly(client.Logout, redirect) ||
      !hasExactly(client.Read, 'email', 'email_verified', 'name') || !hasExactly(client.Write, 'email', 'name') ||
      (client.DefaultRedirect != null && client.DefaultRedirect !== redirect) ||
      client.Revocation !== true || client.ExistenceErrors !== 'ENABLED') {
    throw new Error('El cliente público de Cognito difiere del flujo de Google y del retorno previstos.')
  }
}

export async function pilotDestination(aws, account, region) {
  if (!/^\d{12}$/.test(account ?? '') || !/^[a-z]{2}-[a-z]+-\d+$/.test(region ?? '')) {
    throw new Error('Indica la cuenta y región del piloto en HOMEGYM_PILOT_AWS_ACCOUNT y HOMEGYM_PILOT_AWS_REGION.')
  }
  const identity = await aws('sts', 'get-caller-identity')
  if (identity.Account !== account) throw new Error('El perfil personal no corresponde a la cuenta prevista del piloto.')

  async function stack(name) {
    const { Stacks } = await aws('cloudformation', 'describe-stacks', '--stack-name', name).catch(() => {
      throw new Error('No se pudo consultar ' + name + ' con el perfil personal en la región indicada.')
    })
    const [row, extra] = Stacks ?? []
    const prefix = `arn:aws:cloudformation:${region}:${account}:stack/${name}/`
    if (!row || extra || row.StackName !== name || !row.StackId?.startsWith(prefix) || !supported.has(row.StackStatus)) {
      throw new Error('No se pudo comprobar la pila ' + name + ' en el destino previsto.')
    }
    return row
  }
  const [site, accounts] = await Promise.all([stack(siteStack), stack(accountsStack)])
  const bucket = stackOutput(site, 'PilotSiteBucket')
  const pilotOrigin = stackOutput(site, 'PilotOrigin')
  const { StackResourceSummaries: resources = [] } = await aws('cloudformation', 'list-stack-resources', '--stack-name', site.StackId)
  const resource = type => resourceId(resources, type)
  const id = resource('CloudFront::Distribution')
  const gateId = resource('CloudFront::Function')
  const accessId = resource('CloudFront::OriginAccessControl')
  const headersId = resource('CloudFront::ResponseHeadersPolicy')
  if (!/^homegympilotweb-[a-z0-9-]+$/.test(bucket) || resource('S3::Bucket') !== bucket ||
      !/^[A-Z0-9]+$/.test(id ?? '') || !/^[A-Z0-9]+$/.test(accessId ?? '') ||
      !/^[a-f0-9-]{36}$/.test(headersId ?? '') || !gateId || !/^https:\/\/[a-z0-9]+\.cloudfront\.net$/.test(pilotOrigin)) {
    throw new Error('Las salidas del sitio deben corresponder a sus propios recursos.')
  }
  const [{ Distribution: edge }, { PublicAccessBlockConfiguration: block }] = await Promise.all([
    aws('cloudfront', 'get-distribution', '--id', id),
    aws('s3api', 'get-public-access-block', '--bucket', bucket, '--expected-bucket-owner', account),
  ])
  const config = edge?.DistributionConfig
  const [origin, other] = config?.Origins?.Items ?? []
  const behavior = config?.DefaultCacheBehavior
  const associations = behavior?.FunctionAssociations
  const [viewer, extraViewer] = associations?.Items ?? []
  const functionPrefix = `arn:aws:cloudfront::${account}:function/`
  const functionArn = viewer?.FunctionARN
  const functionName = functionArn?.startsWith(functionPrefix) ? functionArn.slice(functionPrefix.length) : ''
  if (edge?.ARN !== `arn:aws:cloudfront::${account}:distribution/${id}` || edge?.Status !== 'Deployed' ||
      'https://' + edge.DomainName !== pilotOrigin || config?.Enabled !== true || other ||
      origin?.DomainName !== `${bucket}.s3.${region}.amazonaws.com` || origin.OriginPath !== '/site' ||
      origin.OriginAccessControlId !== accessId || !origin.S3OriginConfig || origin.S3OriginConfig.OriginAccessIdentity ||
      behavior?.TargetOriginId !== origin.Id || behavior.ViewerProtocolPolicy !== 'https-only' ||
      behavior.AllowedMethods?.Items?.length !== 2 || !behavior.AllowedMethods.Items.includes('GET') ||
      !behavior.AllowedMethods.Items.includes('HEAD') || config.CacheBehaviors?.Quantity !== 0 ||
      behavior.CachePolicyId !== cachingDisabled || behavior.OriginRequestPolicyId || behavior.ForwardedValues ||
      behavior.ResponseHeadersPolicyId !== headersId || (behavior.LambdaFunctionAssociations?.Quantity ?? 0) !== 0 ||
      behavior.RealtimeLogConfigArn || config.Logging?.Enabled || (config.CustomErrorResponses?.Quantity ?? 0) !== 0 ||
      associations?.Quantity !== 1 || extraViewer || viewer?.EventType !== 'viewer-request' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(functionName) || (gateId !== functionName && gateId !== functionArn) ||
      !['BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy', 'RestrictPublicBuckets'].every(key => block?.[key] === true)) {
    throw new Error('La distribución o el bloqueo público del bucket no corresponden al sitio del piloto.')
  }

  const [{ FunctionSummary: gate }, { OriginAccessControl: access }, { ResponseHeadersPolicy: headers }] = await Promise.all([
    aws('cloudfront', 'describe-function', '--name', functionName, '--stage', 'LIVE'),
    aws('cloudfront', 'get-origin-access-control', '--id', accessId),
    aws('cloudfront', 'get-response-headers-policy', '--id', headersId),
  ])
  if (gate?.Name !== functionName || gate.FunctionMetadata?.Stage !== 'LIVE' ||
      gate.FunctionMetadata.FunctionARN !== functionArn) {
    throw new Error('La función de rutas del piloto no está publicada en LIVE.')
  }
  const signing = access?.OriginAccessControlConfig
  if (access?.Id !== accessId || signing?.SigningBehavior !== 'always' ||
      signing.SigningProtocol !== 'sigv4' || signing.OriginAccessControlOriginType !== 's3') {
    throw new Error('La política de acceso al origen del piloto no firma todas las solicitudes a S3.')
  }
  const security = headers?.ResponseHeadersPolicyConfig?.SecurityHeadersConfig
  if (headers?.Id !== headersId || security?.ContentTypeOptions?.Override !== true ||
      security.FrameOptions?.Override !== true || security.FrameOptions.FrameOption !== 'DENY' ||
      security.ReferrerPolicy?.Override !== true || security.ReferrerPolicy.ReferrerPolicy !== 'no-referrer') {
    throw new Error('La política de cabeceras del piloto difiere de la configuración esperada.')
  }
  await Promise.all([verifyCognito(aws, accounts, account, region, pilotOrigin), verifyAccountApi(aws, accounts, account, region, pilotOrigin)])
  return { bucket, pilotOrigin, rows: accounts.Outputs }
}

export async function pilotFiles(directory) {
  const files = new Map()
  for (const item of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (item.isDirectory()) continue
    const file = join(item.parentPath, item.name)
    const key = relative(directory, file).split(sep).join('/')
    if (!item.isFile() || !pilotStaticPath.test('/' + key)) throw new Error('El build del piloto contiene un archivo fuera del sitio.')
    files.set(key, { file, type: contentType[extname(key)], checksum: sha(await readFile(file)) })
  }
  const page = files.get('index.html')
  const html = page && await readFile(page.file, 'utf8')
  const entry = html && /<script\b[^>]*\btype="module"[^>]*\bsrc="\/(assets\/[\w-]+\.js)"/.exec(html)?.[1]
  if (!entry || !files.has(entry)) throw new Error('El HTML del piloto no incluye un módulo de entrada válido.')
  return { files, entry }
}

export async function uploadPilot(aws, { bucket, account }, files) {
  const page = files.get('index.html')
  if (!page) throw new Error('Falta el HTML de entrada del piloto.')
  async function upload(key, artifact) {
    const result = await aws('s3api', 'put-object', '--bucket', bucket, '--expected-bucket-owner', account,
      '--key', 'site/' + key, '--body', artifact.file, '--content-type', artifact.type, '--cache-control', 'no-store',
      '--checksum-sha256', artifact.checksum)
    if (result.ChecksumSHA256 !== artifact.checksum) throw new Error('S3 devolvió una huella distinta para el sitio del piloto.')
  }
  const assets = [...files].filter(([key]) => key !== 'index.html')
  for (let from = 0; from < assets.length; from += 8) {
    const batch = await Promise.allSettled(assets.slice(from, from + 8).map(([key, artifact]) => upload(key, artifact)))
    const failure = batch.find(result => result.status === 'rejected')
    if (failure) throw failure.reason
  }
  await upload('index.html', page)
}

async function main() {
  const [demoOrigin, mode, ...extra] = process.argv.slice(2)
  if (!demoOrigin || (mode !== undefined && mode !== '--publicar') || extra.length) {
    throw new Error('Uso: npm run pilot:publish -- <origen-demo> [--publicar]')
  }
  const { HOMEGYM_PILOT_AWS_ACCOUNT: account, HOMEGYM_PILOT_AWS_REGION: region } = process.env
  async function aws(service, command, ...args) {
    try {
      const { stdout } = await execute('aws', [service, command, ...args, '--profile', 'personal', '--region', region,
        '--output', 'json', '--no-cli-pager', '--no-cli-auto-prompt'], {
        env: { ...process.env, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'true' }, timeout: 45_000, windowsHide: true,
      })
      return JSON.parse(stdout)
    } catch {
      throw new Error('Falló AWS CLI al ejecutar ' + service + ' ' + command + ' con el perfil personal.')
    }
  }
  const { bucket, ...destination } = await pilotDestination(aws, account, region)
  const settings = { ...destination, demoOrigin, environment: loadEnv('pilot', process.cwd(), 'VITE_') }
  await verifyPilotLive(settings)
  const temp = resolve(tmpdir())
  const directory = await mkdtemp(join(temp, 'homegym-pilot-publish-'))
  try {
    await import('./media.mjs')
    await build({ mode: 'pilot', logLevel: 'error', build: { outDir: directory } })
    const { files, entry } = await pilotFiles(directory)
    if (mode !== '--publicar') {
      console.log('Sitio del piloto comprobado sin escritura en AWS. Archivos válidos', files.size)
      return
    }
    await uploadPilot(aws, { bucket, account }, files)
    for (const [path, key] of [['/', 'index.html'], ['/' + entry, entry]]) {
      const response = await fetch(destination.pilotOrigin + path, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15_000) })
      const artifact = files.get(key)
      if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== artifact.type.split(';')[0] ||
          artifact.checksum !== sha(Buffer.from(await response.arrayBuffer()))) {
        throw new Error('La copia servida por el piloto difiere de lo publicado.')
      }
    }
    console.log('Frontend del piloto publicado y cotejado en', destination.pilotOrigin)
  } finally {
    if (dirname(directory) === temp) await rm(directory, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'No se pudo preparar la publicación del piloto.')
    process.exitCode = 1
  }
}
