import { createHash } from 'node:crypto'
import { providerCost, type ProviderEvidence, type coachBudget } from '../../src/coach/budget'
import { extractBedrockUsageLog, type BedrockUsageExpectation } from './bedrock-usage-log'

type UsageScope = Omit<BedrockUsageExpectation, 'modelId' | 'maxInputTokens' | 'maxOutputTokens'>
type Reservations = Pick<ReturnType<typeof coachBudget>, 'providerReservation'>

export function novaUsageReceipt({ attemptId, rateVersion, inputTokens, outputTokens, actual, requestId }:
  Pick<ProviderEvidence, 'attemptId' | 'rateVersion'> & {
    inputTokens: number; outputTokens: number; actual: number; requestId?: string
  },
): ProviderEvidence {
  // Mantener la huella guardada por las respuestas directas anteriores.
  const source = 'nova-converse-response'
  const evidenceId = createHash('sha256').update(JSON.stringify([
    source, attemptId, rateVersion, requestId ?? null,
    inputTokens, outputTokens, inputTokens + outputTokens,
  ])).digest('hex')
  return { attemptId, rateVersion, source, evidenceId, kind: 'usage', actual }
}

/** El origen del registro y el ámbito esperado se verifican fuera del estimador. */
export async function estimateNovaUsage(budget: Reservations, scope: UsageScope, record: unknown) {
  if (!/^[a-f0-9]{64}$/.test(scope.attemptId) ||
      !Number.isSafeInteger(scope.windowStartMs) || scope.windowStartMs < 0) return
  const reservation = await budget.providerReservation(scope.attemptId)
  if (!reservation || reservation.reservedAtMs === undefined) return
  const { rate, id, attemptId, rateVersion, period, state, reservedAtMs } = reservation
  const usage = extractBedrockUsageLog(record, {
    ...scope,
    attemptId,
    windowStartMs: Math.max(scope.windowStartMs, reservedAtMs),
    modelId: rate.modelId,
    maxInputTokens: rate.maxInputTokens,
    maxOutputTokens: rate.maxOutputTokens,
  })
  if (!usage) return
  return { id, attemptId, rateVersion, period, state, ...usage,
    costMicros: providerCost(rate, usage.inputTokens, usage.outputTokens) }
}

/** Recibe un registro autenticado y el ámbito del intento obtenido por el servidor. */
export async function reconcileNovaUsageLog(
  budget: Reservations & Pick<ReturnType<typeof coachBudget>, 'reconcile'>,
  scope: UsageScope,
  record: unknown,
) {
  const usage = await estimateNovaUsage(budget, scope, record)
  if (!usage) return
  return budget.reconcile(usage.id, novaUsageReceipt({ ...usage, actual: usage.costMicros }))
}
