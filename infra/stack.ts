import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import {
  CfnDynamicReference, CfnDynamicReferenceService, CfnOutput, CfnParameter,
  Duration, IgnoreMode, RemovalPolicy, Stack,
  aws_apigatewayv2 as http, aws_cognito as cognito, aws_dynamodb as dynamo,
  aws_iam as iam, aws_lambda as lambda, aws_logs as logs,
} from 'aws-cdk-lib'
import type { Construct } from 'constructs'

export class AccountStack extends Stack {
  constructor(scope: Construct, id: string, backendDir: string) {
    super(scope, id, { terminationProtection: true })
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
    const login = `https://${domain.ref}.auth.${this.region}.amazoncognito.com`
    const outputs = {
      AppOriginUrl: origin, AccountEndpoint: `${api.apiEndpoint}/account`,
      UserPoolId: pool.ref, ClientId: client.ref, CognitoDomain: login, CognitoIssuer: pool.attrProviderUrl,
      RedirectUri: redirect, GoogleCallback: `${login}/oauth2/idpresponse`,
    }
    for (const [name, value] of Object.entries(outputs)) new CfnOutput(this, name, { value })
  }
}
