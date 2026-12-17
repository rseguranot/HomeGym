import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  Duration, Stack, aws_dynamodb as dynamo, aws_iam as iam, aws_lambda as lambda,
  aws_logs as logs, aws_s3 as s3,
} from 'aws-cdk-lib'
import { Construct } from 'constructs'

export interface PhotoApiAccess {
  readonly bucket: s3.IBucket
  readonly table: dynamo.ITable
  readonly userPoolId: string
  readonly clientId: string
  readonly appOrigin: string
  readonly ownerSub: string
}

export interface PhotoApiProps {
  /** Directorio private/photo-api producido por la compilación de Linux x64. */
  readonly bundleDir: string
  /** Omitir para preparar la función apagada, con acceso solo a sus logs. */
  readonly access?: PhotoApiAccess
}

function nonemptyFile(path: string): boolean {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  return Boolean(stats?.isFile() && stats.size)
}

function validateBundle(directory: string) {
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() ||
      !nonemptyFile(join(directory, 'index.js'))) {
    throw new Error('Falta private/photo-api/index.js. Compila la API de fotos en Linux x64 primero.')
  }

  const entries = readdirSync(directory).sort()
  const modules = join(directory, 'node_modules')
  if (entries.length !== 3 || entries.join(',') !== 'index.js,node_modules,package.json' ||
      !lstatSync(modules, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('La raíz de private/photo-api debe contener solo index.js, package.json y node_modules.')
  }
  const packageFile = join(directory, 'package.json')
  if (!nonemptyFile(packageFile) || JSON.parse(readFileSync(packageFile, 'utf8'))?.type !== 'commonjs') {
    throw new Error('El package.json de private/photo-api debe declarar type commonjs.')
  }

  const packages = join(modules, '@img')
  // El smoke de Linux comprueba la arquitectura ELF y la carga de los binarios.
  const nativeFiles = [
    [join(packages, 'sharp-linux-x64', 'lib'), /^sharp-linux-x64(?:-\d+\.\d+\.\d+)?\.node$/],
    [join(packages, 'sharp-libvips-linux-x64', 'lib'), /^libvips-cpp\.so(?:\.\d+)*$/],
  ] as const
  for (const [libraryDir, extension] of nativeFiles) {
    if (!lstatSync(libraryDir, { throwIfNoEntry: false })?.isDirectory() ||
        !readdirSync(libraryDir).some(file => extension.test(file) && nonemptyFile(join(libraryDir, file)))) {
      throw new Error('Faltan los binarios nativos de Sharp o libvips para Linux x64 en private/photo-api.')
    }
  }
}

function keyConditions(keys: string[]) {
  return {
    'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': keys },
    Null: { 'dynamodb:LeadingKeys': 'false' },
  }
}

function grantPhotoStore(role: iam.Role, table: dynamo.ITable) {
  role.addToPolicy(new iam.PolicyStatement({
    actions: ['dynamodb:GetItem', 'dynamodb:ConditionCheckItem'],
    resources: [table.tableArn],
    // La autorización lee identidad y membresía. Store verifica estas filas en la transacción.
    conditions: keyConditions(['login:*', 'account:*', 'accounts:owner', 'family:*', 'photos:*']),
  }))
  role.addToPolicy(new iam.PolicyStatement({
    actions: ['dynamodb:PutItem', 'dynamodb:DeleteItem'],
    resources: [table.tableArn],
    conditions: {
      ...keyConditions(['photos:*']),
      StringEquals: { 'dynamodb:EnclosingOperation': 'TransactWriteItems' },
    },
  }))
}

function photoSessionRole(scope: Construct, executionRole: iam.Role, bucket: s3.IBucket) {
  const actions = ['GetObject', 'PutObject']
  const uuidShape = '????????-????-4???-????-????????????'
  const caller = new iam.ArnPrincipal(executionRole.roleArn).withSessionTags().withConditions({
    Null: { 'aws:TagKeys': 'false', 'sts:TransitiveTagKeys': 'true' },
    'ForAllValues:StringEquals': { 'aws:TagKeys': ['hgProfileId', 'hgPhotoId', 'hgAction'] },
    StringEquals: { 'aws:RequestTag/hgAction': actions },
    // El servidor valida los UUID canónicos y la titularidad antes de obtener la sesión.
    StringLike: { 'aws:RequestTag/hgProfileId': uuidShape, 'aws:RequestTag/hgPhotoId': uuidShape },
    StringNotLike: { 'aws:RequestTag/hgProfileId': '*/*', 'aws:RequestTag/hgPhotoId': '*/*' },
  })
  const objectArn = bucket.arnForObjects('progress/v1/${aws:PrincipalTag/hgProfileId}/${aws:PrincipalTag/hgPhotoId}')
  const account = Stack.of(scope).account
  const statements = actions.map(action => new iam.PolicyStatement({
    actions: [`s3:${action}`],
    resources: [objectArn],
    conditions: {
      Bool: { 'aws:SecureTransport': 'true' },
      StringEquals: {
        'aws:PrincipalTag/hgAction': action, 's3:authType': 'REST-HEADER', 's3:ResourceAccount': account,
        ...(action === 'PutObject' && {
          's3:if-none-match': '*', 's3:x-amz-server-side-encryption': 'AES256',
        }),
      },
    },
  }))
  const role = new iam.Role(scope, 'SessionRole', {
    assumedBy: caller,
    inlinePolicies: { OnePhoto: new iam.PolicyDocument({ statements }) },
  })
  executionRole.addToPolicy(new iam.PolicyStatement({
    actions: ['sts:AssumeRole', 'sts:TagSession'],
    resources: [role.roleArn],
  }))
  return role
}

/** Función aislada del piloto. Una integración futura decide si admite su sesión en el bucket. */
export class PhotoApi extends Construct {
  readonly handler: lambda.IFunction
  readonly sessionRole?: iam.IRole

  constructor(scope: Construct, id: string, { bundleDir, access }: PhotoApiProps) {
    super(scope, id)
    validateBundle(bundleDir)

    const role = new iam.Role(this, 'ExecutionRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    })
    const logGroup = new logs.LogGroup(this, 'Logs', { retention: logs.RetentionDays.ONE_WEEK })
    logGroup.grants.write(role)

    let environment: Record<string, string> = { PROGRESS_PHOTOS_API: 'disabled' }
    if (access) {
      grantPhotoStore(role, access.table)
      this.sessionRole = photoSessionRole(this, role, access.bucket)
      environment = {
        PROGRESS_PHOTOS_API: 'enabled', TABLE_NAME: access.table.tableName,
        APP_ORIGIN: access.appOrigin, OWNER_SUB: access.ownerSub,
        USER_POOL_ID: access.userPoolId, CLIENT_ID: access.clientId,
        PROGRESS_PHOTOS_BUCKET: access.bucket.bucketName, PROGRESS_PHOTOS_ROLE_ARN: this.sessionRole.roleArn,
      }
    }

    this.handler = new lambda.Function(this, 'Handler', {
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.X86_64,
      handler: 'index.handler',
      timeout: Duration.seconds(28),
      code: lambda.Code.fromAsset(bundleDir),
      environment,
      logGroup,
      role,
    })
  }
}
