import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { aws_iam as iam, aws_lambda as lambda, aws_logs as logs } from 'aws-cdk-lib'
import { Construct } from 'constructs'

export interface PhotoApiProps {
  /** Directorio private/photo-api producido por la compilación de Linux x64. */
  readonly bundleDir: string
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

/** Prepara la función aislada con acceso limitado a su grupo de logs. */
export class PhotoApi extends Construct {
  readonly handler: lambda.IFunction

  constructor(scope: Construct, id: string, { bundleDir }: PhotoApiProps) {
    super(scope, id)
    validateBundle(bundleDir)

    const role = new iam.Role(this, 'ExecutionRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    })
    const logGroup = new logs.LogGroup(this, 'Logs', { retention: logs.RetentionDays.ONE_WEEK })
    logGroup.grants.write(role)

    this.handler = new lambda.Function(this, 'Handler', {
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.X86_64,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(bundleDir),
      environment: { PROGRESS_PHOTOS_API: 'disabled' },
      logGroup,
      role,
    })
  }
}
