import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { pilotDestination, pilotFiles, uploadPilot } from '../../scripts/publish-pilot.mjs'

const account = '000000000000'
const region = 'us-east-1'
const bucket = 'homegympilotweb-pilotsite-test123'
const id = 'ETEST123'
const domain = 'dsynthetic.cloudfront.net'
const origin = 'https://' + domain
const accountRows = [{ OutputKey: 'AppOriginUrl', OutputValue: origin }]
const output = (OutputKey: string, OutputValue: string) => ({ OutputKey, OutputValue })
const stack = (name: string) => ({ StackName: name, StackStatus: 'CREATE_COMPLETE',
  StackId: `arn:aws:cloudformation:${region}:${account}:stack/${name}/synthetic`,
  Outputs: name === 'HomeGymAccounts' ? accountRows : [output('PilotOrigin', origin), output('PilotSiteBucket', bucket)],
})

function fixture() {
  const site = stack('HomeGymPilotWeb')
  const identity = { Account: account }
  const resources = { StackResourceSummaries: [
    { ResourceType: 'AWS::S3::Bucket', PhysicalResourceId: bucket },
    { ResourceType: 'AWS::CloudFront::Distribution', PhysicalResourceId: id },
  ] }
  const block = { PublicAccessBlockConfiguration: {
    BlockPublicAcls: true, IgnorePublicAcls: true, RestrictPublicBuckets: true, BlockPublicPolicy: true,
  } }
  const edge = { Distribution: { ARN: `arn:aws:cloudfront::${account}:distribution/${id}`, Status: 'Deployed', DomainName: domain,
    DistributionConfig: {
      Enabled: true, CacheBehaviors: { Quantity: 0 },
      DefaultCacheBehavior: { TargetOriginId: 'site', ViewerProtocolPolicy: 'https-only', AllowedMethods: { Items: ['HEAD', 'GET'] } },
      Origins: { Items: [{ DomainName: `${bucket}.s3.${region}.amazonaws.com`, OriginPath: '/site',
        OriginAccessControlId: 'ETESTOAC', Id: 'site' }] },
    },
  } }
  const aws = vi.fn(async (_service: string, command: string, ...args: string[]) => {
    switch (command) {
      case 'get-caller-identity': return identity
      case 'describe-stacks': return { Stacks: [args[1] === site.StackName ? site : stack(args[1])] }
      case 'list-stack-resources': expect(args).toEqual(['--stack-name', site.StackId]); return resources
      case 'get-distribution': expect(args).toEqual(['--id', id]); return edge
      case 'get-public-access-block':
        expect(args).toEqual(['--bucket', bucket, '--expected-bucket-owner', account]); return block
      default: throw new Error('Operación inesperada')
    }
  })
  return { aws, site, identity, resources, block, edge }
}

describe('Destino del frontend del piloto', () => {
  it('coteja la cuenta, ambas pilas y el bucket privado por medio de lecturas', async () => {
    const f = fixture()
    await expect(pilotDestination(f.aws, account, region)).resolves.toEqual({ bucket, pilotOrigin: origin, rows: accountRows })
    expect(f.aws.mock.calls.every(([, operation]) => /^(get-|list-|describe-)/.test(operation))).toBe(true)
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
  ])('rechaza cambios en el destino o su configuración', async change => {
    const f = fixture()
    change(f)
    await expect(pilotDestination(f.aws, account, region)).rejects.toThrow(/pila|salidas|distribución/)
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
