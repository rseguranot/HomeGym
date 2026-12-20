import { expect, it } from 'vitest'
import { estimateNovaUsage, reconcileNovaUsageLog } from '../../server/providers/nova-usage-evidence'
import { memoryStore } from '../../server/store'
import { coachBudget } from '../../src/coach/budget'
import { ana, owner } from '../coach/fixtures'

const attemptId = 'a'.repeat(64)
const scope = {
  accountId: '123456789012', region: 'us-east-1', attemptId,
  sessionArn: 'arn:aws:sts::123456789012:assumed-role/CoachFixture/SessionOne',
  windowStartMs: Date.UTC(2027, 0, 31, 23, 59), windowEndMs: Date.UTC(2027, 1, 1, 0, 1),
}
const record = {
  schemaType: 'ModelInvocationLog', schemaVersion: '1.0', operation: 'Converse',
  accountId: scope.accountId, region: scope.region, modelId: 'fixture.model-v1:0',
  identity: { arn: scope.sessionArn }, requestMetadata: { hgAttempt: attemptId },
  timestamp: '2027-02-01T00:00:00Z', requestId: 'fixture-request',
  input: { inputTokenCount: 20 }, output: { outputTokenCount: 3 },
}

async function setup(reservedAtMs = scope.windowStartMs) {
  const store = memoryStore()
  const budget = coachBudget(store, () => reservedAtMs)
  await budget.setLimit(owner, 'global', 200)
  await budget.setLimit(owner, { familyId: 'norte' }, 200)
  await budget.reserve(ana, {
    id: 'fixture-ticket', channel: 'text', maximum: 110,
    provider: {
      attemptId, rateVersion: 'fixture-rate',
      rate: { modelId: record.modelId, inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 2_000_000,
        maxInputTokens: 90, maxOutputTokens: 10 },
    },
  })
  return { store, budget: coachBudget(store, () => scope.windowEndMs) }
}

it('estima el consumo tardío con la tarifa y el período de la reserva sin afectar el saldo', async () => {
  const { budget } = await setup()
  const before = await budget.usage(owner, 'norte')
  const estimate = await estimateNovaUsage(budget, scope, record)
  expect(estimate).toEqual({ id: 'fixture-ticket', attemptId, rateVersion: 'fixture-rate', period: '2027-01',
    state: 'held', requestId: 'fixture-request', inputTokens: 20, outputTokens: 3, costMicros: 26 })
  await expect(estimateNovaUsage(budget, scope, record)).resolves.toEqual(estimate)
  await expect(budget.usage(owner, 'norte')).resolves.toEqual(before)
  await expect(budget.providerReservation(attemptId)).resolves.toMatchObject({ state: 'held' })
})

it('omite registros ausentes y registros incompatibles con la reserva o el ámbito esperado', async () => {
  const { budget } = await setup()
  for (const invalid of [undefined, { ...record, modelId: 'fixture.model-v2:0' },
    { ...record, requestMetadata: { hgAttempt: 'b'.repeat(64) } },
    { ...record, input: { inputTokenCount: 91 } }, { ...record, output: { outputTokenCount: 11 } },
    { ...record, timestamp: '2027-02-01T00:02:00Z' }]) {
    await expect(estimateNovaUsage(budget, scope, invalid)).resolves.toBeUndefined()
  }
  await expect(estimateNovaUsage(budget, { ...scope, attemptId: 'b'.repeat(64) }, record)).resolves.toBeUndefined()
  await expect(budget.providerReservation(attemptId)).resolves.toMatchObject({ state: 'held' })
})

it('no liquida un registro anterior a la reserva aunque caiga dentro de la ventana de observación', async () => {
  const reservedAtMs = scope.windowStartMs + 30_000
  const { budget } = await setup(reservedAtMs)
  const before = await budget.usage(owner, 'norte')
  await expect(reconcileNovaUsageLog(budget, scope, {
    ...record, timestamp: new Date(reservedAtMs - 1).toISOString(),
  })).resolves.toBeUndefined()
  expect(await budget.usage(owner, 'norte')).toEqual(before)
  await expect(reconcileNovaUsageLog(budget, scope, {
    ...record, timestamp: new Date(reservedAtMs).toISOString(),
  })).resolves.toEqual({ changed: true })
  await expect(budget.providerReservation(attemptId)).resolves.toMatchObject({ reservedAtMs, state: 'settled' })
})

it('mantiene retenida una reserva antigua sin hora y no inventa un inicio de intento', async () => {
  const { budget, store } = await setup()
  await store.run(async tx => {
    const row = (await tx.get<Record<string, unknown>>('coach:request:fixture-ticket'))!
    delete row.reservedAtMs
    tx.put('coach:request:fixture-ticket', row)
  })
  await expect(reconcileNovaUsageLog(budget, scope, record)).resolves.toBeUndefined()
  await expect(budget.providerReservation(attemptId)).resolves.toMatchObject({ state: 'held', period: '2027-01' })
})
