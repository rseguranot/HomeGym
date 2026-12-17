import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import {
  ArnFormat, Duration, IgnoreMode, RemovalPolicy, Stack,
  aws_cognito as cognito, aws_dynamodb as dynamo, aws_iam as iam, aws_lambda as lambda,
  aws_logs as logs, region_info as regions,
} from 'aws-cdk-lib'
import type { Construct } from 'constructs'

const stackName = 'HomeGymCognitoErasureLab'
const guardName = `${stackName}-SignupGuard`
const jobKeys = 'cognito-delete:job:*'
const pendingKey = 'cognito-delete:pending'

function parseConfig(value: unknown) {
  const invalid = () => new Error('El laboratorio de bajas requiere un destino AWS explícito y el modo manual-synthetic.')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
  const { mode, account, region, attachGuard } = value as Record<string, unknown>
  const attached = attachGuard === true
  if (Object.keys(value).length !== (attached ? 4 : 3) || mode !== 'manual-synthetic' ||
      (attachGuard !== undefined && !attached) ||
      typeof account !== 'string' || !/^\d{12}$/.test(account) ||
      typeof region !== 'string' || regions.RegionInfo.get(region).partition !== 'aws') throw invalid()
  return { account, region, attached }
}

function bundleCode(root: string, name: string) {
  const dir = join(root, name)
  const entry = lstatSync(join(dir, 'index.js'), { throwIfNoEntry: false })
  if (!entry?.isFile() || !entry.size) throw new Error(`Falta private/${name}/index.js. Compila el paquete del laboratorio.`)
  return lambda.Code.fromAsset(dir, { exclude: ['*', '!index.js', '!package.json'], ignoreMode: IgnoreMode.GIT })
}

function leadingKeys(keys: string[]) {
  return {
    'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': keys },
    Null: { 'dynamodb:LeadingKeys': 'false' },
  }
}

function execution(scope: Construct, id: string) {
  const role = new iam.Role(scope, `${id}Role`, { assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com') })
  const logGroup = new logs.LogGroup(scope, `${id}Logs`, { retention: logs.RetentionDays.ONE_WEEK })
  logGroup.grants.write(role)
  return { role, logGroup }
}

/** Pila de ensayo manual. attachGuard se usa al actualizar una pila preparada. */
export class CognitoErasureLabStack extends Stack {
  readonly userPoolId: string
  readonly guard: lambda.IFunction
  readonly worker: lambda.IFunction

  constructor(scope: Construct, config: unknown, bundleRoot: string) {
    const { account, region, attached } = parseConfig(config)
    super(scope, stackName, { stackName, env: { account, region } })
    const guardCode = bundleCode(bundleRoot, 'cognito-signup-guard')
    const workerCode = bundleCode(bundleRoot, 'cognito-erasure-worker')

    // El guard depende del ID del pool. El ARN físico ya existe al actualizar con attachGuard.
    const guardArn = this.formatArn({
      service: 'lambda', resource: 'function', resourceName: guardName, arnFormat: ArnFormat.COLON_RESOURCE_NAME,
    })
    const pool = new cognito.CfnUserPool(this, 'LabUsers', {
      adminCreateUserConfig: { allowAdminCreateUserOnly: true },
      usernameConfiguration: { caseSensitive: false }, userPoolTier: 'LITE',
      lambdaConfig: attached ? { preSignUp: guardArn } : undefined,
    })
    pool.applyRemovalPolicy(RemovalPolicy.RETAIN)
    this.userPoolId = pool.ref

    const table = new dynamo.Table(this, 'LabErasureTable', {
      partitionKey: { name: 'pk', type: dynamo.AttributeType.STRING },
      billingMode: dynamo.BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.RETAIN,
    })
    const environment = { USER_POOL_ID: pool.ref, TABLE_NAME: table.tableName }
    const signup = execution(this, 'SignupGuard')
    const signupKeys = leadingKeys([jobKeys])
    signup.role.addToPolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem'], resources: [table.tableArn],
      conditions: {
        ...signupKeys,
        'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['pk'] },
        StringEqualsIfExists: { 'dynamodb:Select': 'SPECIFIC_ATTRIBUTES' },
        Null: { ...signupKeys.Null, 'dynamodb:Attributes': 'false' },
      },
    }))
    const guard = new lambda.Function(this, 'SignupGuard', {
      ...signup, functionName: guardName, code: guardCode,
      runtime: lambda.Runtime.NODEJS_24_X, handler: 'index.handler', timeout: Duration.seconds(5),
      environment: { ...environment, COGNITO_SIGNUP_GUARD: 'enabled' },
    })
    guard.addPermission('AllowLabPool', {
      principal: new iam.ServicePrincipal('cognito-idp.amazonaws.com'),
      sourceArn: pool.attrArn, sourceAccount: account,
    })
    this.guard = guard

    const erasure = execution(this, 'ErasureWorker')
    erasure.role.addToPolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:ConditionCheckItem'], resources: [table.tableArn],
      conditions: leadingKeys([pendingKey, jobKeys, 'cognito-delete:revoked:*', 'login:*']),
    }))
    const writeActions = [
      { action: 'PutItem', keys: [pendingKey, jobKeys] },
      { action: 'DeleteItem', keys: [jobKeys] },
    ]
    for (const { action, keys } of writeActions) {
      erasure.role.addToPolicy(new iam.PolicyStatement({
        actions: [`dynamodb:${action}`], resources: [table.tableArn],
        conditions: {
          ...leadingKeys(keys), StringEquals: { 'dynamodb:EnclosingOperation': 'TransactWriteItems' },
        },
      }))
    }
    erasure.role.addToPolicy(new iam.PolicyStatement({
      actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminDeleteUser'], resources: [pool.attrArn],
    }))
    this.worker = new lambda.Function(this, 'ErasureWorker', {
      ...erasure, code: workerCode, runtime: lambda.Runtime.NODEJS_24_X, handler: 'index.handler',
      timeout: Duration.seconds(60), reservedConcurrentExecutions: 1,
      environment: { ...environment, COGNITO_ERASURE_WORKER: attached ? 'enabled' : 'disabled' },
    })
  }
}
