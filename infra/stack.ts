import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  CfnDynamicReference, CfnDynamicReferenceService, CfnOutput, CfnParameter,
  Duration, IgnoreMode, RemovalPolicy, Stack,
  aws_apigatewayv2 as http, aws_cognito as cognito, aws_dynamodb as dynamo,
  aws_iam as iam, aws_lambda as lambda, aws_logs as logs, aws_s3 as s3,
} from 'aws-cdk-lib'
import type { Construct } from 'constructs'
import { PhotoApi } from './photo-api.js'
import { PhotoCleanup } from './photo-cleanup.js'

interface AndroidDownload {
  key: string
  objectVersion: string
  version: string
  versionCode: number
  sha256: string
  families: string[]
}

function androidDownloadContext(value: unknown): AndroidDownload | 'prepare' | undefined {
  if (value === undefined || value === false || value === 'prepare') {
    return value === 'prepare' ? value : undefined
  }

  const invalid = () => new Error('El contexto androidDownload requiere una APK versionada y familias válidas.')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
  const { key, objectVersion, version, versionCode, sha256, families } = value as Partial<AndroidDownload>
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  if (
    Object.keys(value).length !== 6 ||
    typeof key !== 'string' || key.length > 1024 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*\.apk$/.test(key) ||
    key.split('/').some(part => !part || part === '.' || part === '..') ||
    typeof objectVersion !== 'string' || objectVersion === 'null' || !/^[A-Za-z0-9._~+=/-]{1,1024}$/.test(objectVersion) ||
    typeof version !== 'string' || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version) ||
    typeof versionCode !== 'number' || !Number.isSafeInteger(versionCode) || versionCode <= 0 ||
    typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256) ||
    !Array.isArray(families) || !families.length || !families.every(id => typeof id === 'string' && uuid.test(id)) ||
    new Set(families).size !== families.length
  ) throw invalid()

  return { key, objectVersion, version, versionCode, sha256: sha256.toLowerCase(), families }
}

function configureAndroidDownload(
  stack: Stack, handler: lambda.Function, role: iam.IRole,
  api: http.HttpApi, integration: http.CfnIntegration, release: AndroidDownload | 'prepare' | undefined,
) {
  if (!release) return
  const bucket = new s3.Bucket(stack, 'AndroidReleases', {
    blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
    encryption: s3.BucketEncryption.S3_MANAGED,
    enforceSSL: true,
    versioned: true,
    removalPolicy: RemovalPolicy.RETAIN,
  })
  bucket.policy?.applyRemovalPolicy(RemovalPolicy.RETAIN)
  new CfnOutput(stack, 'AndroidReleaseBucketName', {
    description: 'Bucket privado para las versiones de Android del piloto.',
    value: bucket.bucketName,
  })

  // Permite cargar la APK y conocer su VersionId antes de habilitar la ruta.
  if (release === 'prepare') return

  role.addToPrincipalPolicy(new iam.PolicyStatement({
    actions: ['s3:GetObjectVersion'],
    resources: [bucket.arnForObjects(release.key)],
    conditions: { StringEquals: { 's3:VersionId': release.objectVersion } },
  }))
  const environment = {
    ANDROID_APK_BUCKET: bucket.bucketName,
    ANDROID_APK_KEY: release.key,
    ANDROID_APK_VERSION_ID: release.objectVersion,
    ANDROID_APK_VERSION: release.version,
    ANDROID_APK_VERSION_CODE: String(release.versionCode),
    ANDROID_APK_SHA256: release.sha256,
    ANDROID_APK_FAMILIES: JSON.stringify(release.families),
  }
  for (const [key, value] of Object.entries(environment)) handler.addEnvironment(key, value)

  const path = '/account/android-download'
  new http.CfnRoute(stack, 'AndroidDownloadPost', {
    apiId: api.apiId, routeKey: 'POST ' + path, authorizationType: 'NONE',
    target: `integrations/${integration.ref}`,
  })
  handler.addPermission('InvokeAndroidDownload', {
    principal: new iam.ServicePrincipal('apigateway.amazonaws.com'),
    sourceArn: api.arnForExecuteApi('POST', path, '$default'),
  })
}

function configureProgressPhotos(stack: Stack, handler: lambda.Function, executionRole: iam.IRole) {
  const bucket = new s3.Bucket(stack, 'ProgressPhotos', {
    blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
    encryption: s3.BucketEncryption.S3_MANAGED, enforceSSL: true,
    removalPolicy: RemovalPolicy.RETAIN,
    // El borrado definitivo no debe dejar versiones recuperables de una foto.
    versioned: false,
    lifecycleRules: [{ id: 'AbortIncompleteUploads', abortIncompleteMultipartUploadAfter: Duration.days(1) }],
  })

  // El servidor actual no maneja fotos. Hasta integrarlo, se deniega todo acceso a los objetos.
  let access: iam.Role | undefined
  if (stack.node.tryGetContext('progressPhotoAccess') === 'enabled') {
    const uuid = '????????-????-4???-????-????????????'
    const actions = ['GetObject', 'PutObject', 'DeleteObject']
    const caller = new iam.ArnPrincipal(executionRole.roleArn).withSessionTags().withConditions({
      Null: { 'aws:TagKeys': 'false', 'sts:TransitiveTagKeys': 'true' },
      'ForAllValues:StringEquals': { 'aws:TagKeys': ['hgProfileId', 'hgPhotoId', 'hgAction'] },
      StringEquals: { 'aws:RequestTag/hgAction': actions },
      // IAM comprueba la forma y los separadores. El servidor valida los UUID y la titularidad.
      StringLike: { 'aws:RequestTag/hgProfileId': uuid, 'aws:RequestTag/hgPhotoId': uuid },
      StringNotLike: { 'aws:RequestTag/hgProfileId': '*/*', 'aws:RequestTag/hgPhotoId': '*/*' },
    })
    const photo = bucket.arnForObjects('progress/v1/${aws:PrincipalTag/hgProfileId}/${aws:PrincipalTag/hgPhotoId}')
    const statements = actions.map(action => new iam.PolicyStatement({
      actions: [`s3:${action}`], resources: [photo],
      conditions: {
        StringEquals: {
          'aws:PrincipalTag/hgAction': action, 's3:authType': 'REST-HEADER', 's3:ResourceAccount': stack.account,
          ...(action === 'PutObject' && {
            's3:if-none-match': '*', 's3:x-amz-server-side-encryption': 'AES256',
          }),
        },
      },
    }))
    access = new iam.Role(stack, 'ProgressPhotoAccess', {
      assumedBy: caller, inlinePolicies: { OnePhoto: new iam.PolicyDocument({ statements }) },
    })
    handler.addEnvironment('PROGRESS_PHOTOS_BUCKET', bucket.bucketName)
    handler.addEnvironment('PROGRESS_PHOTOS_ROLE_ARN', access.roleArn)
  }
  bucket.addToResourcePolicy(new iam.PolicyStatement({
    sid: 'IsolateProgressPhotos', effect: iam.Effect.DENY,
    principals: [new iam.AnyPrincipal()], actions: ['s3:*'], resources: [bucket.arnForObjects('*')],
    conditions: access ? { ArnNotEquals: { 'aws:PrincipalArn': access.roleArn } } : undefined,
  }))
  bucket.policy?.applyRemovalPolicy(RemovalPolicy.RETAIN)
  return bucket
}

export class AccountStack extends Stack {
  constructor(scope: Construct, id: string, backendDir: string) {
    super(scope, id, { terminationProtection: true })
    const androidDownload = androidDownloadContext(this.node.tryGetContext('androidDownload'))
    const photoApi = this.node.tryGetContext('progressPhotoApi')
    const photoCleanup = this.node.tryGetContext('progressPhotoCleanup')
    if (photoApi !== undefined && photoApi !== 'prepare') {
      throw new Error('progressPhotoApi solo admite prepare para sintetizar la API desactivada.')
    }
    if (photoApi === 'prepare' && this.node.tryGetContext('progressPhotoAccess') === 'enabled') {
      throw new Error('La preparación de la API de fotos requiere que el acceso anterior siga desactivado.')
    }
    if (photoCleanup !== undefined && photoCleanup !== 'prepare') {
      throw new Error('progressPhotoCleanup solo admite prepare para sintetizar el limpiador desactivado.')
    }
    const bundle = lstatSync(join(backendDir, 'index.js'), { throwIfNoEntry: false })
    if (!bundle?.isFile() || !bundle.size) {
      throw new Error('Falta private/backend/index.js. Ejecuta npm run api:build en la raíz.')
    }

    const origin = new CfnParameter(this, 'AppOrigin', {
      type: 'String',
      description: 'Origen HTTPS del frontend sin ruta ni barra final.',
      allowedPattern: '^https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}(?::[1-9][0-9]{0,4})?$',
    }).valueAsString
    const owner = new CfnParameter(this, 'OwnerSub', {
      type: 'String', noEcho: true, default: 'UNASSIGNED',
      description: 'Sub de Cognito verificado de forma independiente. UNASSIGNED no coincide con un UUID.',
      allowedPattern: '^(?:UNASSIGNED|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$',
    }).valueAsString
    const domainPrefix = new CfnParameter(this, 'CognitoDomainPrefix', {
      type: 'String', maxLength: 63,
      allowedPattern: '^(?!.*(?:aws|amazon|cognito))[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$',
    }).valueAsString
    const googleId = new CfnParameter(this, 'GoogleClientId', {
      type: 'String', allowedPattern: '^[A-Za-z0-9_-]+\\.apps\\.googleusercontent\\.com$',
    }).valueAsString
    const googleSecret = new CfnParameter(this, 'GoogleSecretName', {
      type: 'String', noEcho: true, allowedPattern: '^[a-zA-Z0-9/_+=.@-]{1,512}$',
      description: 'Nombre de un secreto externo con la propiedad JSON client_secret.',
    }).valueAsString

    const pool = new cognito.CfnUserPool(this, 'Users', {
      adminCreateUserConfig: { allowAdminCreateUserOnly: true },
      usernameConfiguration: { caseSensitive: false },
      issuerConfiguration: { type: 'ORIGINAL' },
      deletionProtection: 'ACTIVE',
      userPoolTier: 'LITE',
    })
    pool.applyRemovalPolicy(RemovalPolicy.RETAIN)
    const domain = new cognito.CfnUserPoolDomain(this, 'Domain', {
      userPoolId: pool.ref, domain: domainPrefix, managedLoginVersion: 1,
    })
    const google = new cognito.CfnUserPoolIdentityProvider(this, 'Google', {
      userPoolId: pool.ref, providerName: 'Google', providerType: 'Google',
      providerDetails: {
        client_id: googleId,
        client_secret: new CfnDynamicReference(CfnDynamicReferenceService.SECRETS_MANAGER,
          `${googleSecret}:SecretString:client_secret`).toString(),
        authorize_scopes: 'openid email profile',
      },
      attributeMapping: { email: 'email', email_verified: 'email_verified', name: 'name' },
    })
    const redirect = `${origin}/`
    // PKCE S256 se aplica en el navegador durante la autorización y el canje.
    const client = new cognito.CfnUserPoolClient(this, 'WebClient', {
      userPoolId: pool.ref, generateSecret: false, supportedIdentityProviders: ['Google'],
      allowedOAuthFlowsUserPoolClient: true, allowedOAuthFlows: ['code'],
      allowedOAuthScopes: ['openid', 'email', 'profile'],
      explicitAuthFlows: ['ALLOW_REFRESH_TOKEN_AUTH'],
      callbackUrLs: [redirect], logoutUrLs: [redirect],
      readAttributes: ['email', 'email_verified', 'name'], writeAttributes: ['email', 'name'],
      enableTokenRevocation: true, preventUserExistenceErrors: 'ENABLED',
    })
    client.addResourceDependency(google)

    const table = new dynamo.Table(this, 'Accounts', {
      partitionKey: { name: 'pk', type: dynamo.AttributeType.STRING },
      billingMode: dynamo.BillingMode.PAY_PER_REQUEST,
      deletionProtection: true, removalPolicy: RemovalPolicy.RETAIN,
    })
    const logGroup = new logs.LogGroup(this, 'AccountLogs', { retention: logs.RetentionDays.ONE_WEEK })
    const role = new iam.Role(this, 'ExecutionRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    })
    logGroup.grantWrite(role)
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem'], resources: [table.tableArn],
    }))
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem'],
      resources: [table.tableArn],
      conditions: { 'ForAnyValue:StringEquals': { 'dynamodb:EnclosingOperation': ['TransactWriteItems'] } },
    }))
    const handler = new lambda.Function(this, 'AccountHandler', {
      runtime: lambda.Runtime.NODEJS_24_X, handler: 'index.handler',
      code: lambda.Code.fromAsset(backendDir, { exclude: ['*', '!index.js'], ignoreMode: IgnoreMode.GIT }),
      timeout: Duration.seconds(25), memorySize: 256, logGroup, role,
      environment: {
        TABLE_NAME: table.tableName, USER_POOL_ID: pool.ref, CLIENT_ID: client.ref,
        OWNER_SUB: owner, APP_ORIGIN: origin, ALLOW_TEENS: 'false',
      },
    })
    const photos = configureProgressPhotos(this, handler, role)
    if (photoApi === 'prepare') {
      new PhotoApi(this, 'ProgressPhotoApi', { bundleDir: join(dirname(backendDir), 'photo-api') })
    }
    if (photoCleanup === 'prepare') {
      new PhotoCleanup(this, 'PhotoCleanup', { bucket: photos, table, bundleDir: join(dirname(backendDir), 'photo-worker') })
    }
    const api = new http.HttpApi(this, 'AccountApi', {
      corsPreflight: {
        allowOrigins: [origin], allowMethods: [http.CorsHttpMethod.POST],
        allowHeaders: ['authorization', 'content-type'], allowCredentials: false,
      },
    })
    // server/lambda.ts comprueba el ID token de Cognito y la identidad de Google.
    const integration = new http.CfnIntegration(this, 'AccountIntegration', {
      apiId: api.apiId, integrationType: 'AWS_PROXY', integrationUri: handler.functionArn,
      payloadFormatVersion: '2.0',
    })
    new http.CfnRoute(this, 'AccountPost', {
      apiId: api.apiId, routeKey: 'POST /account', authorizationType: 'NONE',
      target: `integrations/${integration.ref}`,
    })
    handler.addPermission('InvokeAccount', {
      principal: new iam.ServicePrincipal('apigateway.amazonaws.com'),
      sourceArn: api.arnForExecuteApi('POST', '/account', '$default'),
    })
    configureAndroidDownload(this, handler, role, api, integration, androidDownload)
    const login = `https://${domain.ref}.auth.${this.region}.amazoncognito.com`
    const outputs = {
      AppOriginUrl: origin, AccountEndpoint: `${api.apiEndpoint}/account`,
      UserPoolId: pool.ref, ClientId: client.ref, CognitoDomain: login, CognitoIssuer: pool.attrProviderUrl,
      RedirectUri: redirect, GoogleCallback: `${login}/oauth2/idpresponse`,
    }
    for (const [name, value] of Object.entries(outputs)) new CfnOutput(this, name, { value })
  }
}
