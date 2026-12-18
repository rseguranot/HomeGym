import { providerCost, type coachBudget } from '../../src/coach/budget'
import { extractBedrockUsageLog, type BedrockUsageExpectation } from './bedrock-usage-log'

type UsageScope = Omit<BedrockUsageExpectation, 'modelId' | 'maxInputTokens' | 'maxOutputTokens'>
type Reservations = Pick<ReturnType<typeof coachBudget>, 'providerReservation'>

/** El origen del registro y el ámbito esperado se verifican fuera del estimador. */
export async function estimateNovaUsage(budget: Reservations, scope: UsageScope, record: unknown) {
  if (!/^[a-f0-9]{64}$/.test(scope.attemptId)) return
  const reservation = await budget.providerReservation(scope.attemptId)
  if (!reservation) return
  const { rate, id, attemptId, rateVersion, period, state } = reservation
  const usage = extractBedrockUsageLog(record, {
    ...scope,
    attemptId,
    modelId: rate.modelId,
    maxInputTokens: rate.maxInputTokens,
    maxOutputTokens: rate.maxOutputTokens,
  })
  if (!usage) return
  return { id, attemptId, rateVersion, period, state, ...usage,
    costMicros: providerCost(rate, usage.inputTokens, usage.outputTokens) }
}
