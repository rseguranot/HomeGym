import { join } from 'node:path'
import {
  CfnOutput, Duration, RemovalPolicy, Stack,
  aws_dynamodb as dynamo, aws_iam as iam, aws_s3 as s3, region_info as regions,
} from 'aws-cdk-lib'
import type { Construct } from 'constructs'
import { PhotoApi } from './photo-api.js'
import { PhotoCleanup } from './photo-cleanup.js'

const stackName = 'HomeGymPhotoIamLab'

function parseConfig(value: unknown) {
  const invalid = () => new Error('La configuración de fotos debe identificar el laboratorio manual con datos ficticios y un destino AWS explícito.')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
  const { mode, account, region, userPoolId, clientId, appOrigin, ownerSub } = value as Record<string, unknown>
  if (Object.keys(value).length !== 7 || mode !== 'manual-synthetic' ||
      typeof account !== 'string' || !/^\d{12}$/.test(account) ||
      typeof region !== 'string' || regions.RegionInfo.get(region).partition !== 'aws' ||
      typeof userPoolId !== 'string' || userPoolId.length > 55 ||
      !/^[a-z0-9-]+_[A-Za-z0-9]+$/.test(userPoolId) || !userPoolId.startsWith(`${region}_`) ||
      typeof clientId !== 'string' || !/^[\w+]{1,128}$/.test(clientId) ||
      typeof appOrigin !== 'string' || !appOrigin.startsWith('https://') || URL.parse(appOrigin)?.origin !== appOrigin ||
      typeof ownerSub !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(ownerSub)) {
    throw invalid()
  }
  return { account, region, userPoolId, clientId, appOrigin, ownerSub }
}

/** Pila exclusiva para invocaciones manuales con perfiles y fotos ficticios. */
export class PhotoLabStack extends Stack {
  constructor(scope: Construct, config: unknown, bundleRoot: string) {
    const { account, region, ...identity } = parseConfig(config)
    super(scope, stackName, { stackName, env: { account, region } })

    const table = new dynamo.Table(this, 'LabIndex', {
      partitionKey: { name: 'pk', type: dynamo.AttributeType.STRING },
      billingMode: dynamo.BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.RETAIN,
    })
    const bucket = new s3.Bucket(this, 'LabPhotos', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: false,
      lifecycleRules: [{ id: 'AbortIncompleteUploads', abortIncompleteMultipartUploadAfter: Duration.days(1) }],
      removalPolicy: RemovalPolicy.RETAIN,
    })
    const api = new PhotoApi(this, 'PhotoApi', {
      bundleDir: join(bundleRoot, 'photo-api'),
      access: { ...identity, bucket, table },
    })
    const cleaner = new PhotoCleanup(this, 'PhotoCleanup', {
      bundleDir: join(bundleRoot, 'photo-worker'), bucket, table, manual: true,
    })
    if (!api.sessionRole) throw new Error('Falta el rol de sesión de la API del laboratorio.')
    bucket.addToResourcePolicy(new iam.PolicyStatement({
      sid: 'IsolateLabPhotos', effect: iam.Effect.DENY,
      principals: [new iam.AnyPrincipal()], actions: ['s3:*'], resources: [bucket.arnForObjects('*')],
      conditions: { ArnNotEquals: { 'aws:PrincipalArn': [api.sessionRole.roleArn, cleaner.deleteRole.roleArn] } },
    }))
    bucket.policy?.applyRemovalPolicy(RemovalPolicy.RETAIN)

    new CfnOutput(this, 'PhotoApiFunctionArn', { value: api.handler.functionArn })
    new CfnOutput(this, 'PhotoCleanupFunctionArn', { value: cleaner.worker.functionArn })
  }
}
