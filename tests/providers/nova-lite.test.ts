import { describe, expect, it, vi } from 'vitest'
import { createNovaLite, type ConverseInput, type ConverseTransport, type NovaQuestion } from '../../server/providers/nova-lite'
import { reconcileNovaUsageLog } from '../../server/providers/nova-usage-evidence'
import { memoryStore } from '../../server/store'
import { coachBudget } from '../../src/coach'
import { account, ana, juan, owner, rosa } from '../coach/fixtures'

const question = { type: 'ask', id: 'consulta_01', text: '¿Cómo me organizo hoy?' } as const
const usage = { inputTokens: 101, outputTokens: 3, totalTokens: 104 }
const message = { role: 'assistant', content: [{ text: ' ¡Vamos' }, { text: ' allá! ' }] }
const answer = { stopReason: 'end_turn', output: { message }, usage }
// Tarifas ficticias. El máximo de 4096 entradas y 384 salidas cuesta 1600 microdólares.
const microsPerMillion = { input: 250_000, output: 1_500_000 }

async function setup(global = 5000, family = 5000) {
  const store = memoryStore()
  const budget = coachBudget(store, () => Date.UTC(2027, 0, 1))
  await budget.setLimit(owner, 'global', global)
  await budget.setLimit(owner, { familyId: 'norte' }, family)
  const converse = vi.fn<ConverseTransport>().mockResolvedValue(answer)
  const options = { enabled: true, converse, budget, microsPerMillion, inputTokenBound: () => 4096 }
  const { ask } = createNovaLite(options)
  const totals = () => budget.usage(owner, 'norte')
  return { ask, budget, converse, options, store, totals }
}

describe('Nova 2 Lite en el servidor privado', () => {
  it.each([
    { global: 2408, family: 2408, admitted: true },
    { global: 2407, family: 2408, admitted: false },
    { global: 2408, family: 2407, admitted: false },
  ])('aplica la reserva de referencia a ambos saldos ($global global, $family familiar)', async ({ global, family, admitted }) => {
    const { options, converse, totals } = await setup(global, family)
    // Referencia de AWS para Virginia del Norte. La respuesta y los saldos son ficticios.
    const { ask } = createNovaLite({ ...options, microsPerMillion: { input: 330_000, output: 2_750_000 } })
    converse.mockResolvedValueOnce({
      ...answer, usage: { inputTokens: 4096, outputTokens: 384, totalTokens: 4480 },
    })
    if (admitted) {
      await expect(ask(ana, question)).resolves.toMatchObject({ costMicros: 2408 })
      await expect(ask(ana, { ...question, id: 'consulta_02' })).rejects.toMatchObject({ status: 429 })
      expect(converse).toHaveBeenCalledTimes(1)
    } else {
      await expect(ask(ana, question)).rejects.toMatchObject({ status: 429 })
      expect(converse).not.toHaveBeenCalled()
    }
    const spent = admitted ? 2408 : 0
    const balances = await totals()
    expect(balances.global).toMatchObject({ spent, held: 0 })
    expect(balances.family).toMatchObject({ spent, held: 0 })
  })

  it.each([false, true])('concilia la misma invocación una sola vez con registro previo a la respuesta: %s', async logFirst => {
    const { ask, budget, converse, totals } = await setup()
    const timestamp = '2027-01-01T00:00:00Z'
    const principal = {
      accountId: '123456789012', region: 'us-east-1',
      sessionArn: 'arn:aws:sts::123456789012:assumed-role/CoachFixture/SessionOne',
      windowStartMs: Date.parse(timestamp), windowEndMs: Date.parse(timestamp),
    }
    const requestId = 'fixture-request'
    const reconcileLog = (input: Parameters<ConverseTransport>[0], changes: Record<string, unknown> = {}) =>
      reconcileNovaUsageLog(budget, { ...principal, attemptId: input.requestMetadata.hgAttempt }, {
        schemaType: 'ModelInvocationLog', schemaVersion: '1.0', operation: 'Converse', timestamp,
        accountId: principal.accountId, region: principal.region, identity: { arn: principal.sessionArn },
        requestMetadata: input.requestMetadata, modelId: input.modelId, requestId,
        input: { inputTokenCount: usage.inputTokens }, output: { outputTokenCount: usage.outputTokens },
        ...changes,
      })
    converse.mockImplementationOnce(async input => {
      if (logFirst) await expect(reconcileLog(input)).resolves.toEqual({ changed: true })
      return { ...answer, $metadata: { requestId } }
    })
    await expect(ask(ana, question)).resolves.toMatchObject({ costMicros: 30 })
    const [input] = converse.mock.calls[0]
    await expect(reconcileLog(input)).resolves.toEqual({ changed: false })
    await expect(reconcileLog(input, { requestId: 'otro-request' })).rejects.toThrow('otro resultado')
    await expect(reconcileLog(input, { input: { inputTokenCount: 100 } })).rejects.toThrow('otro resultado')
    const { global, family } = await totals()
    expect(global).toMatchObject({ spent: 30, held: 0 })
    expect(family).toEqual(global)
    expect(converse).toHaveBeenCalledTimes(1)
  })

  it('requiere activación explícita y una configuración válida antes de reservar', async () => {
    const { options, converse, budget } = await setup()
    const reserve = vi.spyOn(budget, 'reserve')
    await expect(createNovaLite().ask(ana, question)).rejects.toMatchObject({ status: 503 })
    for (const change of [
      { enabled: undefined }, { enabled: false }, { enabled: 'true' as unknown as boolean },
      { inputTokenBound: undefined as unknown as () => number },
      { budget: { ...budget, pauseProvider: undefined as unknown as typeof budget.pauseProvider } },
      { timeoutMs: 0 }, { timeoutMs: 0.5 }, { timeoutMs: 30_001 },
      { microsPerMillion: { input: 0, output: 1 } },
      { microsPerMillion: { input: 1, output: Number.NaN } },
      { microsPerMillion: { input: -1, output: 1 } },
    ]) {
      const provider = createNovaLite({ ...options, ...change })
      await expect(provider.ask(ana, question)).rejects.toMatchObject({ status: 503 })
    }
    expect(reserve).not.toHaveBeenCalled()
    expect(converse).not.toHaveBeenCalled()
  })

  it.each([undefined, -1, 0, 2.5, Number.NaN, Number.POSITIVE_INFINITY, 4097])(
    'rechaza un límite de entrada ausente, inválido o excedido antes de reservar (%s)', async value => {
      const { budget, converse, options } = await setup()
      const reserve = vi.spyOn(budget, 'reserve')
      const { ask } = createNovaLite({ ...options, inputTokenBound: () => value })
      await expect(ask(ana, question)).rejects.toMatchObject({ status: value === 4097 ? 413 : 503 })
      expect(reserve).not.toHaveBeenCalled()
      expect(converse).not.toHaveBeenCalled()
    },
  )

  it('oculta los detalles de un fallo al comprobar el límite de entrada', async () => {
    const { budget, converse, options } = await setup()
    const reserve = vi.spyOn(budget, 'reserve')
    const { ask } = createNovaLite({ ...options, inputTokenBound: () => { throw new Error('contenido ficticio privado') } })
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 503, message: 'No se pudo comprobar el límite de entrada del coach.' })
    expect(reserve).not.toHaveBeenCalled()
    expect(converse).not.toHaveBeenCalled()
  })

  it('liquida el consumo comprobado y retira la respuesta si el límite local fue insuficiente', async () => {
    const { budget, converse, options, store, totals } = await setup()
    const { ask } = createNovaLite({ ...options, inputTokenBound: () => usage.inputTokens - 1 })
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 502 })
    const { global, family } = await totals()
    expect(global).toMatchObject({ spent: 30, held: 0 })
    expect(family).toEqual(global)
    await budget.setLimit(owner, { familyId: 'sur' }, 5000)
    const restarted = coachBudget(store, () => Date.UTC(2027, 1, 1))
    const other = createNovaLite({ ...options, budget: restarted,
      microsPerMillion: { ...microsPerMillion, input: 300_000 } })
    const retry = { ...question, id: 'consulta_ampliada' }
    await expect(other.ask(rosa, retry)).rejects.toMatchObject({ status: 503, message: /límites/ })
    await expect(other.ask(rosa, retry)).rejects.toMatchObject({ status: 503, message: /límites/ })
    expect(converse).toHaveBeenCalledTimes(1)
    expect((await restarted.usage(owner, 'sur')).global).toMatchObject({ held: 0, carriedHeld: 0, spent: 0 })
  })

  it.each([
    { inputTokens: 4097, outputTokens: 3, totalTokens: 4100 },
    { inputTokens: 101, outputTokens: 385, totalTokens: 486 },
  ])('pausa el modelo ante consumo por encima del tope y conserva la reserva (%#)', async observed => {
    const { ask, converse, totals } = await setup()
    converse.mockResolvedValueOnce({ ...answer, usage: observed })
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 502 })
    await expect(ask(ana, { ...question, id: 'consulta_nueva' })).rejects.toMatchObject({ status: 503, message: /límites/ })
    expect(converse).toHaveBeenCalledTimes(1)
    expect((await totals()).global).toMatchObject({ held: 1600, spent: 0 })
  })

  it('comprueba el envío completo antes de reservar y lo aísla de cambios del comprobador', async () => {
    const { budget, options, converse } = await setup()
    const reserve = vi.spyOn(budget, 'reserve')
    let captured: ConverseInput | undefined
    const { ask } = createNovaLite({ ...options, inputTokenBound: request => {
      expect(reserve).not.toHaveBeenCalled()
      captured = structuredClone(request)
      request.system[0].text = 'edición ficticia'
      return usage.inputTokens
    } })
    await expect(ask(ana, question)).resolves.toMatchObject({ costMicros: 30 })
    expect(converse.mock.calls[0][0]).toEqual(captured)
    expect(captured?.messages[0].content).toEqual([{ text: question.text }])
  })

  it('reserva en ambos ámbitos antes de llamar y liquida el consumo una vez, sin enviar la cuenta', async () => {
    const { ask, budget, converse, store, totals } = await setup()
    const reserve = vi.spyOn(budget, 'reserve')
    const reconcile = vi.spyOn(budget, 'reconcile')
    converse.mockImplementationOnce(async ({ requestMetadata }) => {
      const { global, family } = await totals()
      expect(global).toMatchObject({ held: 1600, spent: 0 })
      expect(family).toEqual(global)
      const [, reservation] = reserve.mock.calls[0]
      expect(await store.run(tx => tx.get('coach:request:' + reservation.id))).toMatchObject({
        state: 'held', provider: { attemptId: requestMetadata.hgAttempt },
      })
      expect(await budget.providerReservation(requestMetadata.hgAttempt)).toMatchObject({
        id: reservation.id, maximum: 1600, state: 'held', rate: {
          modelId: 'us.amazon.nova-2-lite-v1:0', inputMicrosPerMillion: 250_000, outputMicrosPerMillion: 1_500_000,
          maxInputTokens: 4096, maxOutputTokens: 384,
        },
      })
      return { ...answer, trace: 'interno', usage: { ...usage, cacheReadInputTokens: 0 } }
    })
    await expect(ask(ana, { ...question, text: ' ¿Cómo  me organizo\nhoy? ' })).resolves.toEqual({
      reply: '¡Vamos allá!', usage, costMicros: 30,
    })
    const [input, options] = converse.mock.calls[0]
    expect(input).toEqual({
      modelId: 'us.amazon.nova-2-lite-v1:0',
      system: [{ text: expect.stringContaining('español dominicano') }],
      messages: [{ role: 'user', content: [{ text: question.text }] }],
      inferenceConfig: { maxTokens: 384, temperature: 0.1 },
      requestMetadata: { hgAttempt: reserve.mock.calls[0][1].provider?.attemptId },
    })
    expect(options.abortSignal.aborted).toBe(false)
    const { global, family } = await totals()
    expect(global).toMatchObject({ held: 0, spent: 30 })
    expect(family).toEqual(global)
    const [id, receipt] = reconcile.mock.calls[0]
    expect(input.requestMetadata).toEqual({ hgAttempt: receipt.attemptId })
    expect(receipt).toEqual({
      attemptId: expect.stringMatching(/^[a-f0-9]{64}$/),
      rateVersion: expect.stringMatching(/^[a-f0-9]{64}$/),
      source: 'nova-converse-response',
      evidenceId: expect.stringMatching(/^[a-f0-9]{64}$/),
      kind: 'usage',
      actual: 30,
    })
    expect(await store.run(tx => tx.get('coach:request:' + id))).toMatchObject({ state: 'settled', receipt })
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 409 })
    expect(converse).toHaveBeenCalledTimes(1)
    await ask(juan, question)
    expect((await totals()).family.spent).toBe(60)
  })

  it('envía la misma referencia opaca de reserva y cierre para la foto', async () => {
    const { ask, budget, converse, store } = await setup()
    const reserve = vi.spyOn(budget, 'reserve')
    const reconcile = vi.spyOn(budget, 'reconcile')
    // PNG sintético de un píxel, sin datos de cámara.
    const bytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC',
      'base64',
    )
    const profileId = 'perfil-ficticio'
    await ask(account('norte', profileId), {
      type: 'photo', id: 'foto_ficticia', text: '¿Ves arroz?', photo: { format: 'png', bytes },
    })
    const { requestMetadata } = converse.mock.calls[0][0]
    const [, reservation] = reserve.mock.calls[0]
    const [closed, receipt] = reconcile.mock.calls[0]
    expect(requestMetadata).toEqual({ hgAttempt: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(requestMetadata).toEqual({ hgAttempt: reservation.provider?.attemptId })
    expect(requestMetadata).toEqual({ hgAttempt: receipt.attemptId })
    expect(requestMetadata.hgAttempt).not.toBe(reservation.id)
    expect(closed).toBe(reservation.id)
    expect(await store.run(tx => tx.get('coach:request:' + closed))).toMatchObject({
      state: 'settled', provider: { attemptId: requestMetadata.hgAttempt },
    })
    expect(converse).toHaveBeenCalledTimes(1)
  })

  it('genera una huella estable del uso, con el identificador interno de respuesta cuando existe', async () => {
    async function receipt(response: unknown) {
      const { ask, budget, converse } = await setup()
      const reconcile = vi.spyOn(budget, 'reconcile')
      converse.mockResolvedValueOnce(response)
      await ask(ana, question)
      return reconcile.mock.calls[0][1]
    }
    const first = await receipt({ ...answer, $metadata: { requestId: 'respuesta-a' } })
    expect(await receipt({
      ...answer,
      output: { message: { ...message, content: [{ text: 'Contenido distinto' }] } },
      $metadata: { requestId: 'respuesta-a' },
    })).toEqual(first)
    const withoutId = await receipt(answer)
    expect(withoutId.evidenceId).not.toBe(first.evidenceId)
    expect(await receipt({ ...answer, $metadata: { requestId: 'x'.repeat(129) } })).toEqual(withoutId)
    expect((await receipt({ ...answer, $metadata: { requestId: 'respuesta-b' } })).evidenceId)
      .not.toBe(first.evidenceId)
    // Dos usos válidos con el mismo coste redondeado siguen siendo comprobantes distintos.
    const otherUsage = { ...usage, inputTokens: 100, totalTokens: 103 }
    expect(await receipt({ ...answer, usage: otherUsage, $metadata: { requestId: 'respuesta-a' } }))
      .toMatchObject({ actual: 30, evidenceId: expect.not.stringMatching(first.evidenceId) })
  })

  it('vincula la tarifa a los importes aunque el máximo redondeado sea igual', async () => {
    const { ask, budget, converse, options } = await setup()
    const reserve = vi.spyOn(budget, 'reserve')
    await ask(ana, question)
    const priced = createNovaLite({
      ...options,
      microsPerMillion: { input: microsPerMillion.input + 1, output: microsPerMillion.output - 11 },
    })
    await expect(priced.ask(ana, question)).rejects.toThrow(/conflicto/)
    const first = reserve.mock.calls[0][1]
    const changed = reserve.mock.calls[1][1]
    expect(first.maximum).toBe(changed.maximum)
    expect(first.provider?.attemptId).toBe(changed.provider?.attemptId)
    expect(first.provider?.rateVersion).not.toBe(changed.provider?.rateVersion)
    expect(converse).toHaveBeenCalledTimes(1)
  })

  it('rechaza cuentas inactivas y consultas o campos ajenos al contrato antes de reservar', async () => {
    const { ask, budget, converse } = await setup()
    const reserve = vi.spyOn(budget, 'reserve')
    await expect(ask({ ...ana, status: 'inactive' }, question)).rejects.toThrow(/activa/)
    for (const change of [
      { id: 'corto' }, { type: 'voice' }, { text: ' \n ' }, { text: 'a\u0000b' },
      { text: 'x\u202ey' }, { text: 'a'.repeat(321) }, { text: ' '.repeat(1280) + 'x' },
      { text: 123 }, { familyId: 'sur' }, { maximum: 1 }, { modelId: 'otro' }, { system: [] },
      { requestMetadata: { hgAttempt: 'valor-cliente' } },
    ]) {
      await expect(ask(ana, { ...question, ...change } as NovaQuestion)).rejects.toMatchObject({ status: 400 })
    }
    expect(reserve).not.toHaveBeenCalled()
    expect(converse).not.toHaveBeenCalled()
    await ask(ana, { ...question, text: '🏀'.repeat(320) })
    expect(converse).toHaveBeenCalledTimes(1)
  })

  it.each([[1599, 5000], [5000, 1599]])('respeta los topes general %i y familiar %i', async (g, f) => {
    const { ask, converse, totals } = await setup(g, f)
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 429 })
    expect(converse).not.toHaveBeenCalled()
    expect((await totals()).global).toMatchObject({ held: 0, spent: 0 })
  })

  it('dos solicitudes simultáneas con el mismo ID hacen una sola llamada', async () => {
    const { ask, converse, totals } = await setup()
    const attempts = await Promise.allSettled([ask(ana, question), ask(ana, question)])
    expect(attempts).toContainEqual(expect.objectContaining({ status: 'fulfilled' }))
    expect(attempts).toContainEqual({ status: 'rejected', reason: expect.objectContaining({ status: 409 }) })
    expect(converse).toHaveBeenCalledTimes(1)
    expect((await totals()).global.spent).toBe(30)
  })

  it('corta la espera aunque el transporte ignore el aborto y no procesa la respuesta tardía', async () => {
    const { options, budget, converse, totals } = await setup()
    const reconcile = vi.spyOn(budget, 'reconcile')
    let complete!: (result: unknown) => void
    converse.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
    vi.useFakeTimers()
    try {
      const { ask } = createNovaLite({ ...options, timeoutMs: 50 })
      const pending = expect(ask(ana, question)).rejects.toMatchObject({ status: 504 })
      await vi.advanceTimersByTimeAsync(49)
      const { abortSignal } = converse.mock.calls[0][1]
      expect(abortSignal.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await pending
      expect(abortSignal.aborted).toBe(true)
      complete(answer)
      await expect(ask(ana, question)).rejects.toMatchObject({ status: 409 })
      expect(converse).toHaveBeenCalledTimes(1)
      expect(reconcile).not.toHaveBeenCalled()
      expect((await totals()).global).toMatchObject({ held: 1600, spent: 0 })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('no filtra errores del transporte, ni reintenta, ni libera un cobro incierto', async () => {
    const { ask, converse, totals } = await setup()
    converse.mockRejectedValueOnce(new Error('detalle privado del transporte'))
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 502, message: 'No se pudo consultar al coach.' })
    expect(converse).toHaveBeenCalledTimes(1)
    expect((await totals()).family).toMatchObject({ held: 1600, spent: 0 })
  })

  it('no entrega la respuesta si falla el cierre y conserva la reserva para conciliar', async () => {
    const { ask, converse, budget, totals } = await setup()
    vi.spyOn(budget, 'reconcile').mockRejectedValueOnce(new Error('cierre pendiente'))
    await expect(ask(ana, question)).rejects.toThrow('cierre pendiente')
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 409 })
    expect(converse).toHaveBeenCalledTimes(1)
    expect((await totals()).global).toMatchObject({ held: 1600, spent: 0 })
  })

  it('liquida solo la entrada si no se generaron tokens de salida y descarta el texto', async () => {
    const { ask, converse, totals } = await setup()
    converse.mockResolvedValueOnce({ ...answer, usage: { inputTokens: 101, outputTokens: 0, totalTokens: 101 } })
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 502 })
    expect((await totals()).family).toMatchObject({ held: 0, spent: 26 })
  })

  it.each([
    undefined, null, {}, { ...usage, totalTokens: 1 }, { ...usage, cacheWriteInputTokens: 1 },
    { ...usage, cacheDetails: [{}] },
    { inputTokens: 4097, outputTokens: 3, totalTokens: 4100 },
    { inputTokens: 1, outputTokens: 385, totalTokens: 386 },
    { inputTokens: 0, outputTokens: 3, totalTokens: 3 },
    { inputTokens: 1, outputTokens: -1, totalTokens: 0 },
    { inputTokens: 1, outputTokens: 0.5, totalTokens: 1.5 },
  ])('mantiene la reserva si el consumo no es verificable, caso %#', async invalid => {
    const { ask, converse, totals } = await setup()
    converse.mockResolvedValueOnce({ ...answer, usage: invalid })
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 502 })
    expect((await totals()).global).toMatchObject({ held: 1600, spent: 0 })
  })

  it.each([
    { stopReason: 'max_tokens' }, { stopReason: 'content_filtered' }, { stopReason: 'tool_use' },
    { output: undefined }, { output: { message: { ...message, role: 'user' } } },
    ...[[], [{ text: '\n' }], [{ text: 'abc\u0000' }], [{ text: 'á'.repeat(2049) }],
      [{ text: 'ok', toolUse: {} }], [{ text: 'sí' }, { image: {} }]]
      .map(content => ({ output: { message: { ...message, content } } })),
  ])('liquida un consumo válido sin entregar contenido inválido, caso %#', async invalid => {
    const { ask, converse, totals } = await setup()
    converse.mockResolvedValueOnce({ ...answer, ...invalid })
    await expect(ask(ana, question)).rejects.toMatchObject({ status: 502 })
    expect((await totals()).family).toMatchObject({ held: 0, spent: 30 })
  })
})
