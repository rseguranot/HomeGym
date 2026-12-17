export type BedrockUsageExpectation = {
  accountId: string
  region: string
  modelId: string
  sessionArn: string
  attemptId: string
  windowStartMs: number
  windowEndMs: number
  maxInputTokens: number
  maxOutputTokens: number
}

export type BedrockObservedUsage = {
  requestId: string
  inputTokens: number
  outputTokens: number
}

const logFields = [
  'schemaType', 'schemaVersion', 'timestamp', 'accountId', 'region', 'requestId', 'operation',
  'modelId', 'identity', 'requestMetadata', 'input', 'output',
]
const stsSession = /^arn:[a-z0-9-]+:sts::(\d{12}):assumed-role\/[A-Za-z0-9+=,.@_-]{1,64}\/[A-Za-z0-9+=,.@_-]{1,64}$/

function fields(value: unknown, allowed: readonly string[]): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) return
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return
  const keys = Reflect.ownKeys(value)
  const result: Record<string, unknown> = Object.create(null)
  for (const key of keys) {
    if (typeof key !== 'string' || !allowed.includes(key)) return
    const property = Object.getOwnPropertyDescriptor(value, key)
    if (!property?.enumerable || !Object.hasOwn(property, 'value')) return
    result[key] = property.value
  }
  return result
}

function integer(value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value)
}

function expectedScope(expected: BedrockUsageExpectation) {
  const session = typeof expected.sessionArn === 'string' ? stsSession.exec(expected.sessionArn) : null
  return matches(expected.accountId, /^\d{12}$/) &&
    matches(expected.region, /^[a-z0-9-]{1,64}$/) &&
    matches(expected.modelId, /^[!-~]{1,2048}$/) &&
    session?.[1] === expected.accountId &&
    matches(expected.attemptId, /^[a-f0-9]{64}$/) &&
    integer(expected.windowStartMs, 0) && integer(expected.windowEndMs, expected.windowStartMs) &&
    integer(expected.maxInputTokens, 1) && integer(expected.maxOutputTokens, 0)
}

function withinWindow(value: unknown, startMs: number, endMs: number) {
  if (typeof value !== 'string') return false
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!match) return false
  const [, clock, fraction = ''] = match
  const wallTime = clock + '.' + fraction.slice(0, 3).padEnd(3, '0') + 'Z'
  const wallMs = Date.parse(wallTime)
  if (!Number.isFinite(wallMs) || new Date(wallMs).toISOString() !== wallTime) return false
  const instant = Date.parse(value)
  return instant >= startMs && instant <= endMs && (instant !== endMs || !/[1-9]/.test(fraction.slice(3)))
}

/** La procedencia se autentica antes de entregar al extractor el registro JSON. */
export function extractBedrockUsageLog(
  value: unknown, expected: BedrockUsageExpectation,
): BedrockObservedUsage | undefined {
  try {
    if (!expectedScope(expected)) return
    const log = fields(value, logFields)
    if (!log || log.schemaType !== 'ModelInvocationLog' || log.schemaVersion !== '1.0' ||
        log.operation !== 'Converse' || log.accountId !== expected.accountId ||
        log.region !== expected.region || log.modelId !== expected.modelId ||
        !matches(log.requestId, /^[A-Za-z0-9_-]{1,128}$/) ||
        !withinWindow(log.timestamp, expected.windowStartMs, expected.windowEndMs)) return

    const identity = fields(log.identity, ['arn'])
    const metadata = fields(log.requestMetadata, ['hgAttempt'])
    if (identity?.arn !== expected.sessionArn || metadata?.hgAttempt !== expected.attemptId) return

    const input = fields(log.input, ['inputContentType', 'inputTokenCount'])
    const output = fields(log.output, ['outputContentType', 'outputTokenCount'])
    if (!input || !output ||
        (Object.hasOwn(input, 'inputContentType') && input.inputContentType !== 'application/json') ||
        (Object.hasOwn(output, 'outputContentType') && output.outputContentType !== 'application/json') ||
        !integer(input.inputTokenCount, 1, expected.maxInputTokens) ||
        !integer(output.outputTokenCount, 0, expected.maxOutputTokens)) return

    return { requestId: log.requestId, inputTokens: input.inputTokenCount, outputTokens: output.outputTokenCount }
  } catch {
    return undefined
  }
}
