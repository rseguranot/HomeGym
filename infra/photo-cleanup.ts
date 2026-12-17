import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import {
  Duration, IgnoreMode, Stack,
  aws_dynamodb as dynamo, aws_iam as iam, aws_lambda as lambda, aws_logs as logs,
  aws_s3 as s3, aws_scheduler as scheduler,
} from 'aws-cdk-lib'
import { Construct } from 'constructs'

export interface PhotoCleanupProps {
  /** Bucket privado de progreso sin versionado, en la misma cuenta y región. */
  readonly bucket: s3.IBucket
  /** Tabla de cuentas con clave de partición pk. El Worker solo usa el espacio photos:*. */
  readonly table: dynamo.ITable
  /** Directorio private/photo-worker producido por la compilación, con el index.js de index.handler. */
  readonly bundleDir: string
  /** Habilita invocaciones manuales sin encender el horario. */
  readonly manual?: true
}

/** La política del bucket debe admitir deleteRole.roleArn cuando se active el piloto. */
export class PhotoCleanup extends Construct {
  readonly deleteRole: iam.IRole
  readonly worker: lambda.IFunction

  constructor(scope: Construct, id: string, { bucket, table, bundleDir, manual }: PhotoCleanupProps) {
    super(scope, id)
    const bundle = lstatSync(join(bundleDir, 'index.js'), { throwIfNoEntry: false })
    if (!bundle?.isFile() || !bundle.size)
      throw new Error('Falta private/photo-worker/index.js. Compila el Worker de fotos primero.')

    const account = Stack.of(this).account
    const executionRole = new iam.Role(this, 'ExecutionRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    })
    const logGroup = new logs.LogGroup(this, 'Logs', { retention: logs.RetentionDays.ONE_WEEK })
    logGroup.grantWrite(executionRole)

    const queueKeys = {
      'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['photos:*'] },
      Null: { 'dynamodb:LeadingKeys': 'false' },
    }
    executionRole.addToPolicy(new iam.PolicyStatement({
      // ConditionCheckItem solo autoriza la comprobación de una fila dentro de una transacción.
      actions: ['dynamodb:GetItem', 'dynamodb:ConditionCheckItem'],
      resources: [table.tableArn],
      conditions: queueKeys,
    }))
    executionRole.addToPolicy(new iam.PolicyStatement({
      actions: ['dynamodb:PutItem', 'dynamodb:DeleteItem'],
      resources: [table.tableArn],
      conditions: {
        ...queueKeys,
        StringEquals: { 'dynamodb:EnclosingOperation': 'TransactWriteItems' },
      },
    }))

    const uuidShape = '????????-????-4???-????-????????????'
    const worker = new iam.ArnPrincipal(executionRole.roleArn).withSessionTags().withConditions({
      Null: { 'aws:TagKeys': 'false', 'sts:TransitiveTagKeys': 'true' },
      'ForAllValues:StringEquals': { 'aws:TagKeys': ['hgProfileId', 'hgPhotoId', 'hgAction'] },
      StringEquals: { 'aws:RequestTag/hgAction': 'DeleteObject' },
      // El servidor valida UUID canónicos antes de solicitar la sesión.
      StringLike: { 'aws:RequestTag/hgProfileId': uuidShape, 'aws:RequestTag/hgPhotoId': uuidShape },
      StringNotLike: { 'aws:RequestTag/hgProfileId': '*/*', 'aws:RequestTag/hgPhotoId': '*/*' },
    })
    this.deleteRole = new iam.Role(this, 'DeleteRole', {
      assumedBy: worker,
      inlinePolicies: {
        DeleteOnePhoto: new iam.PolicyDocument({ statements: [new iam.PolicyStatement({
          actions: ['s3:DeleteObject'],
          resources: [bucket.arnForObjects('progress/v1/${aws:PrincipalTag/hgProfileId}/${aws:PrincipalTag/hgPhotoId}')],
          conditions: { StringEquals: {
            'aws:PrincipalTag/hgAction': 'DeleteObject', 's3:authType': 'REST-HEADER', 's3:ResourceAccount': account,
          } },
        })] }),
      },
    })
    executionRole.addToPolicy(new iam.PolicyStatement({
      actions: ['sts:AssumeRole', 'sts:TagSession'],
      resources: [this.deleteRole.roleArn],
    }))

    this.worker = new lambda.Function(this, 'Worker', {
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(bundleDir, { exclude: ['*', '!index.js', '!package.json'], ignoreMode: IgnoreMode.GIT }),
      timeout: Duration.seconds(60),
      memorySize: 256,
      reservedConcurrentExecutions: 1,
      logGroup,
      role: executionRole,
      environment: {
        TABLE_NAME: table.tableName,
        PROGRESS_PHOTOS_BUCKET: bucket.bucketName,
        PROGRESS_PHOTO_DELETE_ROLE_ARN: this.deleteRole.roleArn,
        PROGRESS_PHOTO_CLEANUP: manual === true ? 'enabled' : 'disabled',
      },
    })

    const group = new scheduler.CfnScheduleGroup(this, 'ScheduleGroup')
    const invocationRole = new iam.Role(this, 'SchedulerRole', {
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': account, 'aws:SourceArn': group.attrArn } },
      }),
      inlinePolicies: { InvokeWorker: new iam.PolicyDocument({ statements: [new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: [this.worker.functionArn],
      })] }) },
    })
    new scheduler.CfnSchedule(this, 'Schedule', {
      groupName: group.ref,
      scheduleExpression: 'rate(1 minute)',
      state: 'DISABLED',
      flexibleTimeWindow: { mode: 'OFF' },
      target: { arn: this.worker.functionArn, roleArn: invocationRole.roleArn, input: '{}' },
    })
  }
}
