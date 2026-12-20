import {
  ArnFormat, BootstraplessSynthesizer, CfnOutput, RemovalPolicy, Stack,
  aws_cloudfront as cloudfront, aws_iam as iam, aws_s3 as s3, region_info as regions,
} from 'aws-cdk-lib'
import type { Construct } from 'constructs'
import { pilotStaticPath } from '../scripts/pilot-static.mjs'

const stackName = 'HomeGymPilotWeb'
const androidUpdatePath = '/updates/android.json'

function androidAnnouncement(value: unknown) {
  if (value === undefined) return ''
  const error = () => new Error('El anuncio de Android debe contener solo versión, URL raíz del piloto y SHA-256.')
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3) throw error()
  const { version, url, sha256 } = value as Record<string, unknown>
  if (typeof version !== 'string' || version.length > 32 || version !== version.trim() ||
      !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
      typeof sha256 !== 'string' || sha256.length !== 64 || !/^[a-f0-9]{64}$/i.test(sha256) ||
      typeof url !== 'string' || !/^https:\/\/[a-z0-9]+\.cloudfront\.net\/$/.test(url)) throw error()
  const origin = new URL(url)
  if (origin.href !== url) throw error()
  const body = JSON.stringify({ version, url, sha256: sha256.toLowerCase() })
  return `
  if (request.uri === ${JSON.stringify(androidUpdatePath)}) {
    if (!request.headers.host || request.headers.host.value !== ${JSON.stringify(origin.host)}) return { statusCode: 404 };
    var response = { statusCode: 200, headers: {
      'content-type': { value: 'application/json; charset=utf-8' },
      'cache-control': { value: 'no-store' },
      'x-content-type-options': { value: 'nosniff' },
      'access-control-allow-origin': { value: 'https://localhost' }
    } };
    if (request.method === 'GET') response.body = ${JSON.stringify(body)};
    return response;
  }`
}

export class PilotWebStack extends Stack {
  constructor(scope: Construct, account: string | undefined, region: string | undefined, androidManifest?: unknown) {
    if (!account || !/^\d{12}$/.test(account) || !region || regions.RegionInfo.get(region).partition !== 'aws') {
      throw new Error('Indica la cuenta y región comerciales de AWS para el sitio del piloto.')
    }
    const announcement = androidAnnouncement(androidManifest)
    super(scope, stackName, { stackName, env: { account, region }, terminationProtection: true,
      synthesizer: new BootstraplessSynthesizer(),
      description: 'HomeGym - frontend HTTPS del piloto de cuentas, separado de la demo y la API' })

    const bucket = new s3.Bucket(this, 'PilotSite', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      versioned: true,
      removalPolicy: RemovalPolicy.RETAIN,
    })
    const access = new cloudfront.CfnOriginAccessControl(this, 'SignedOrigin', {
      originAccessControlConfig: {
        name: `${stackName}-site`, originAccessControlOriginType: 's3',
        signingBehavior: 'always', signingProtocol: 'sigv4',
      },
    })
    const gate = new cloudfront.Function(this, 'StaticRoutes', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`function handler(event) {
  var request = event.request;
  if (request.method !== 'GET' && request.method !== 'HEAD') return { statusCode: 405 };${announcement}
  if (request.uri === '/') request.uri = '/index.html';
  if (!${pilotStaticPath}.test(request.uri)) return { statusCode: 404 };
  delete request.headers.authorization;
  delete request.headers.referer;
  request.cookies = {};
  request.querystring = {};
  return request;
}`),
    })
    const headers = new cloudfront.ResponseHeadersPolicy(this, 'BrowserHeaders', {
      securityHeadersBehavior: {
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.NO_REFERRER, override: true },
      },
    })
    const site = new cloudfront.CfnDistribution(this, 'PilotCdn', {
      distributionConfig: {
        enabled: true, priceClass: 'PriceClass_100', httpVersion: 'http2',
        origins: [{ id: 'PilotStaticSite', domainName: bucket.bucketRegionalDomainName, originPath: '/site',
          originAccessControlId: access.attrId, s3OriginConfig: { originAccessIdentity: '' } }],
        defaultCacheBehavior: {
          targetOriginId: 'PilotStaticSite', viewerProtocolPolicy: 'https-only',
          allowedMethods: ['GET', 'HEAD'], cachePolicyId: cloudfront.CachePolicy.CACHING_DISABLED.cachePolicyId,
          responseHeadersPolicyId: headers.responseHeadersPolicyId,
          functionAssociations: [{ eventType: 'viewer-request', functionArn: gate.functionArn }],
        },
      },
    })
    bucket.addToResourcePolicy(new iam.PolicyStatement({
      sid: 'ReadPilotSite', actions: ['s3:GetObject'], resources: [bucket.arnForObjects('site/*')],
      principals: [new iam.ServicePrincipal('cloudfront.amazonaws.com')],
      conditions: { StringEquals: { 'AWS:SourceArn': this.formatArn({
        service: 'cloudfront', region: '', resource: 'distribution', resourceName: site.ref,
        arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
      }) } },
    }))
    bucket.policy?.applyRemovalPolicy(RemovalPolicy.RETAIN)
    new CfnOutput(this, 'PilotOrigin', { value: `https://${site.attrDomainName}` })
    new CfnOutput(this, 'PilotSiteBucket', { value: bucket.bucketName })
  }
}
