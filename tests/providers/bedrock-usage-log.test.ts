import { describe, expect, it, vi } from 'vitest'
import { extractBedrockUsageLog, type BedrockUsageExpectation } from '../../server/providers/bedrock-usage-log'

const expected: BedrockUsageExpectation = {
  accountId: '123456789012',
  region: 'us-east-1',
  modelId: 'us.amazon.nova-2-lite-v1:0',
  sessionArn: 'arn:aws:sts::123456789012:assumed-role/CoachFixture/SessionOne',
  attemptId: 'a'.repeat(64),
  windowStartMs: Date.parse('2027-02-28T23:59:00Z'),
  windowEndMs: Date.parse('2027-03-02T00:00:00Z'),
  maxInputTokens: 4096,
  maxOutputTokens: 384,
}
const requestId = '00000000-0000-4000-8000-000000000001'
const counts = { requestId, inputTokens: 125, outputTokens: 3 }
const input = { inputContentType: 'application/json', inputTokenCount: counts.inputTokens }
const output = { outputContentType: 'application/json', outputTokenCount: counts.outputTokens }

function log(change: Record<string, unknown> = {}) {
  return {
    schemaType: 'ModelInvocationLog', schemaVersion: '1.0', operation: 'Converse',
    accountId: expected.accountId, region: expected.region, modelId: expected.modelId,
    identity: { arn: expected.sessionArn }, requestMetadata: { hgAttempt: expected.attemptId },
    timestamp: '2027-03-01T00:00:00.125Z', requestId, input, output,
    ...change,
  }
}

describe('Evidencia reducida de uso de Bedrock', () => {
  it('extrae solo el identificador AWS y los dos contadores, e incluye uso de entrada sin salida', () => {
    expect(extractBedrockUsageLog(log(), expected)).toEqual(counts)
    expect(extractBedrockUsageLog(log({
      input: { inputTokenCount: 4096 }, output: { outputTokenCount: 0 },
    }), expected)).toEqual({ requestId, inputTokens: 4096, outputTokens: 0 })
  })

  it('exige que la cuenta del ARN coincida con la cuenta esperada aunque el registro coincida por separado', () => {
    const otherAccount = '123456789013'
    const otherSession = expected.sessionArn.replace(expected.accountId, otherAccount)
    const record = log({ identity: { arn: otherSession } })
    expect(extractBedrockUsageLog(record, { ...expected, sessionArn: otherSession })).toBeUndefined()
    expect(extractBedrockUsageLog({ ...record, accountId: otherAccount }, {
      ...expected, sessionArn: otherSession, accountId: otherAccount,
    })).toEqual(counts)
  })

  it.each([
    { schemaType: 'InvocationLog' }, { schemaVersion: 1 }, { schemaVersion: '1.1' },
    { operation: 'ConverseStream' }, { operation: 'InvokeModel' },
    { accountId: '123456789013' }, { region: 'us-west-2' }, { modelId: 'amazon.nova-2-lite-v1:0' },
    { identity: {} }, { identity: { arn: expected.sessionArn + '-other' } },
    { identity: { arn: expected.sessionArn.replace('SessionOne', 'SessionTwo') } },
    { identity: { arn: 'arn:aws:iam::123456789012:role/CoachFixture' } },
    { requestId: undefined }, { requestId: 'identificador con espacios' }, { requestId: 'a'.repeat(129) },
    { requestMetadata: {} }, { requestMetadata: { hgAttempt: 'b'.repeat(64) } },
    { requestMetadata: { hgAttempt: 'A'.repeat(64) } },
    { requestMetadata: { hgAttempt: expected.attemptId, extraTag: 'valor-ajeno' } },
  ])('rechaza formatos, orígenes y marcadores incompatibles, caso %#', change => {
    expect(extractBedrockUsageLog(log(change), expected)).toBeUndefined()
  })

  it('acepta ambos extremos de la ventana y convierte el desplazamiento horario', () => {
    expect(extractBedrockUsageLog(log({ timestamp: '2027-02-28T19:59:00-04:00' }), expected)).toEqual(counts)
    expect(extractBedrockUsageLog(log({ timestamp: '2027-03-02T00:00:00.000000000Z' }), expected)).toEqual(counts)
    expect(extractBedrockUsageLog(log({ timestamp: '2027-03-01T00:00:00.012345678Z' }), expected)).toEqual(counts)
  })

  it.each([
    '2027-02-28T23:58:59.999Z', '2027-03-02T00:00:00.000000001Z', '2027-03-02T00:00:00.001Z',
    '2027-02-30T01:00:00Z', '2027-02-28T24:00:00Z', '2027-03-01T00:00:00', '2027-03-01',
    '2027-03-01T00:00:00+24:00', '2027-03-01T00:00:00Z\n', expected.windowStartMs, null,
  ])('rechaza una hora no verificable o fuera de ventana, caso %#', timestamp => {
    expect(extractBedrockUsageLog(log({ timestamp }), expected)).toBeUndefined()
  })

  it.each([
    { input: null }, { output: [] }, { input: {} }, { output: {} },
    { input: { inputTokenCount: 0 } }, { input: { inputTokenCount: -1 } },
    { input: { inputTokenCount: 4097 } }, { input: { inputTokenCount: '125' } },
    { input: { inputTokenCount: 125.5 } }, { output: { outputTokenCount: -1 } },
    { output: { outputTokenCount: 385 } }, { output: { outputTokenCount: NaN } },
    { output: { outputTokenCount: Infinity } }, { output: { outputTokenCount: Number.MAX_SAFE_INTEGER + 1 } },
    { output: { ...output, outputContentType: null } }, { input: { ...input, inputContentType: 'image/jpeg' } },
    { output: { ...output, outputTokens: 3 } }, { input: { ...input, cacheReadInputTokenCount: 0 } },
    { input: { ...input, cacheWriteInputTokens: 0 } }, { output: { ...output, reasoningTokenCount: 1 } },
    { usage: { totalTokens: 128 } }, { totalTokenCount: 128 },
  ])('rechaza contadores incompletos, fuera del máximo o ambiguos, caso %#', change => {
    expect(extractBedrockUsageLog(log(change), expected)).toBeUndefined()
  })

  it.each([
    { input: { ...input, inputBodyJson: {} } }, { output: { ...output, outputBodyJson: null } },
    { input: { ...input, inputBodyS3Path: 's3://fixture/input' } },
    { output: { ...output, outputBodyS3Path: 's3://fixture/output' } },
    { s3ObjectKey: 'fixture' }, { input: { ...input, inputBody: undefined } },
  ])('descarta la evidencia si aparece un cuerpo o una referencia, caso %#', change => {
    expect(extractBedrockUsageLog(log(change), expected)).toBeUndefined()
  })

  it('no ejecuta getters de cuerpos, campos aprobados ni campos heredados', () => {
    const getter = vi.fn(() => 'contenido-ficticio')
    const body = Object.defineProperty({ ...input }, 'inputBodyJson', { enumerable: true, get: getter })
    const href = Object.defineProperty({ ...output }, 'outputBodyS3Path', { get: getter })
    const subverted = Object.defineProperty({ ...output }, 'outputTokenCount', { enumerable: true, get: getter })
    const inherited = Object.create(Object.defineProperty({}, 'requestId', { get: getter }))
    expect(extractBedrockUsageLog(log({ input: body }), expected)).toBeUndefined()
    expect(extractBedrockUsageLog(log({ output: href }), expected)).toBeUndefined()
    expect(extractBedrockUsageLog(log({ output: subverted }), expected)).toBeUndefined()
    expect(extractBedrockUsageLog(Object.assign(inherited, { schemaType: 'ModelInvocationLog' }), expected)).toBeUndefined()
    expect(getter).not.toHaveBeenCalled()
  })

  it.each([
    { maxInputTokens: 0 }, { maxOutputTokens: -1 }, { windowStartMs: -1 }, { windowEndMs: 0 },
    { windowEndMs: Infinity }, { attemptId: 'opaco' }, { sessionArn: 'arn:aws:iam::123456789012:role/CoachFixture' },
  ])('falla cerrado si la expectativa es inválida, caso %#', invalid => {
    expect(extractBedrockUsageLog(log(), { ...expected, ...invalid })).toBeUndefined()
  })
})
