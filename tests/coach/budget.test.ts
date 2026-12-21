import { describe, expect, it } from 'vitest'
import { memoryStore } from '../../server/store'
import { coachBudget, type Conversation, type ProviderEvidence } from '../../src/coach'
import { ana, juan, owner, rosa } from './fixtures'

const request = (id: string, maximum: number, channel: Conversation['channel'] = 'text') =>
  ({ id, maximum, channel })
const january = Date.UTC(2027, 0, 31, 23, 59)
async function setup(global = 100, family = 100) {
  const store = memoryStore()
  let now = january
  const budget = coachBudget(store, () => now)
  await budget.setLimit(owner, 'global', global)
  for (const familyId of ['norte', 'sur']) await budget.setLimit(owner, { familyId }, family)
  return { store, budget, nextMonth: () => { now += 60_000 } }
}

describe('Topes de conversaciones de IA', () => {
  it('deniega sin topes, con cero, con cuenta inactiva o sin autorización del propietario', async () => {
    const budget = coachBudget(memoryStore())
    expect((await budget.reserve(ana, request('r1', 1))).state).toBe('denied')
    await budget.setLimit(owner, 'global', 90)
    await budget.setLimit(owner, { familyId: 'norte' }, 0)
    expect((await budget.reserve(ana, request('r2', 1, 'voice'))).start).toBe(false)
    const other = { ...owner, identity: { ...owner.identity, sub: 'admin' } }
    expect(() => budget.setLimit(other, 'global', 1000)).toThrow(/propietario/)
    expect(() => budget.usage(other, 'norte')).toThrow(/propietario/)
    expect(() => budget.takeAlerts(other, 'norte')).toThrow(/propietario/)
    expect(() => budget.reserve({ ...ana, status: 'inactive' }, request('r3', 1))).toThrow(/activa/)
  })

  it('reserva ambos máximos juntos y devuelve la diferencia al cerrar', async () => {
    const { budget } = await setup(100, 50)
    expect((await budget.reserve(ana, request('r1', 51))).start).toBe(false)
    expect((await budget.usage(owner, 'norte')).global.held).toBe(0)
    expect((await budget.reserve(ana, request('r2', 50))).start).toBe(true)
    expect(await budget.availability(juan)).toEqual({ text: false, voice: false, savedPlans: true })
    expect((await budget.availability(rosa)).voice).toBe(true)
    expect(await budget.takeAlerts(owner, 'norte')).toEqual([])
    await budget.settle('r2', 13)
    const totals = await budget.usage(owner, 'norte')
    expect(totals.family).toMatchObject({ held: 0, spent: 13, available: 37 })
    expect(totals.global).toMatchObject({ held: 0, spent: 13, available: 87 })
    expect((await budget.reserve(ana, request('r3', 37, 'voice'))).start).toBe(true)
    await budget.release('r3')
    expect((await budget.usage(owner, 'norte')).family).toMatchObject({ held: 0, spent: 13, available: 37 })
  })

  it('serializa dos familias que compiten por el último saldo general', async () => {
    const { budget } = await setup()
    const accepted = await Promise.all([budget.reserve(ana, request('r1', 80)),
      budget.reserve(rosa, request('r2', 80, 'voice'))])
    const winner = accepted.findIndex(r => r.start)
    expect(accepted.filter(r => r.start)).toHaveLength(1)
    expect((await budget.usage(owner, winner ? 'norte' : 'sur')).family.held).toBe(0)
    expect((await budget.usage(owner, 'norte')).global.held).toBe(80)
    await budget.settle(winner ? 'r2' : 'r1', 80)
    expect((await budget.reserve(juan, request('r3', 20))).start).toBe(true)
    await budget.settle('r3', 20)
    for (const actor of [ana, rosa]) {
      expect(await budget.availability(actor)).toEqual({ text: false, voice: false, savedPlans: true })
    }
    const alerts = (await Promise.all([budget.takeAlerts(owner, 'norte'), budget.takeAlerts(owner, 'sur')])).flat()
    expect(alerts.filter(a => a.scope === 'global')).toHaveLength(1)
  })

  it('protege el último cupo de la familia, sin alterar el plan ni bloquear a otra familia', async () => {
    const { store, budget } = await setup(500, 100)
    const saved = { training: ['sesión de ejemplo'], menu: ['comida de ejemplo'] }
    await store.run(async tx => tx.put('account:a', saved))
    const results = await Promise.all([budget.reserve(ana, request('r1', 100)),
      budget.reserve(juan, request('r2', 100, 'voice'))])
    expect(results.filter(r => r.start)).toHaveLength(1)
    await budget.settle(results[0].start ? 'r1' : 'r2', 100)
    expect(await budget.availability(ana)).toEqual({ text: false, voice: false, savedPlans: true })
    expect((await budget.reserve(rosa, request('r3', 100))).start).toBe(true)
    expect(await store.run(tx => tx.get('account:a'))).toEqual(saved)
    expect((await budget.usage(owner, 'norte')).global).toMatchObject({ spent: 100, held: 100 })
  })

  it('un único inicio y un único cobro incluso si hay reintentos concurrentes', async () => {
    const { budget } = await setup()
    const reserve = () => budget.reserve(ana, request('r1', 90))
    const results = await Promise.all([reserve(), reserve(), reserve()])
    expect(results.filter(r => r.start)).toHaveLength(1)
    expect((await budget.usage(owner, 'norte')).global.held).toBe(90)
    await expect(budget.reserve(rosa, request('r1', 90))).rejects.toThrow(/conflicto/)
    await expect(budget.reserve(juan, request('r1', 90))).rejects.toThrow(/conflicto/)
    await expect(budget.reserve(ana, request('r1', 91))).rejects.toThrow(/conflicto/)
    await expect(budget.reserve(ana, request('r1', 90, 'voice'))).rejects.toThrow(/conflicto/)
    const settled = await Promise.all([budget.settle('r1', 86), budget.settle('r1', 86)])
    expect(settled.filter(r => r.changed)).toHaveLength(1)
    expect(await reserve()).toMatchObject({ start: false, state: 'settled' })
    await expect(budget.settle('r1', 87)).rejects.toThrow(/cerró/)
    await expect(budget.release('r1')).rejects.toThrow(/cerró/)
    expect((await budget.usage(owner, 'norte')).family).toMatchObject({ spent: 86, held: 0 })
  })

  it('una liberación duplicada y un cierre simultáneo no dejan saldo negativo', async () => {
    const { budget } = await setup()
    await budget.reserve(ana, request('a', 100))
    expect((await budget.reserve(juan, request('b', 10))).state).toBe('denied')
    await budget.release('a')
    expect((await budget.release('a')).changed).toBe(false)
    expect((await budget.reserve(juan, request('b', 10))).state).toBe('denied')
    await expect(budget.settle('b', 0)).rejects.toThrow(/reserva/)
    await budget.reserve(juan, request('c', 90))
    const results = await Promise.allSettled([budget.settle('c', 53), budget.release('c')])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    const { family, global } = await budget.usage(owner, 'norte')
    expect(family.held).toBe(0)
    expect([0, 53]).toContain(family.spent)
    expect(global).toEqual(family)
  })

  it('avisa al alcanzar exactamente el 80 % consumido una vez por ámbito y por mes', async () => {
    const { budget, nextMonth } = await setup()
    await budget.reserve(ana, request('r1', 100))
    await budget.settle('r1', 79)
    expect(await budget.takeAlerts(owner, 'norte')).toEqual([])
    await budget.reserve(juan, request('r2', 1))
    await budget.settle('r2', 1)
    const alerts = (await Promise.all([budget.takeAlerts(owner, 'norte'), budget.takeAlerts(owner, 'norte')])).flat()
    expect(alerts.map(alert => alert.scope)).toEqual(['global', { familyId: 'norte' }])
    expect(alerts.every(a => a.spent === 80 && a.period === '2027-01')).toBe(true)
    await budget.reserve(ana, request('r3', 20))
    await budget.settle('r3', 20)
    expect(await budget.takeAlerts(owner, 'norte')).toEqual([])
    nextMonth()
    expect((await budget.usage(owner, 'norte')).global.available).toBe(100)
    await budget.reserve(ana, request('r4', 90))
    await budget.settle('r4', 90)
    expect((await budget.takeAlerts(owner, 'norte')).map(a => a.period)).toEqual(['2027-02', '2027-02'])
  })

  it('conserva avisos del mes anterior hasta el acuse de cada entrega', async () => {
    const { budget, store, nextMonth } = await setup()
    await budget.reserve(ana, request('r1', 100))
    nextMonth()
    await budget.settle('r1', 80)
    expect(await budget.pendingAlerts(owner, 'norte')).toEqual([])
    const period = '2027-01'
    const alerts = await budget.pendingAlerts(owner, 'norte', period)
    expect(alerts.map(alert => alert.scope)).toEqual(['global', { familyId: 'norte' }])
    const [global, family] = alerts
    const restarted = coachBudget(store, () => Date.UTC(2027, 1, 1))
    expect(await restarted.pendingAlerts(owner, 'norte', period)).toEqual(alerts)
    expect(await restarted.pendingAlerts(owner, 'sur', period)).toEqual([global])
    expect(() => restarted.acknowledgeAlert(owner, 'sur', period, family.id)).toThrow(/ámbito/)
    expect(() => restarted.acknowledgeAlert(owner, 'norte', '2027-02', family.id)).toThrow(/mes/)
    expect(await restarted.acknowledgeAlert(owner, 'norte', period, family.id)).toEqual({ changed: true })
    expect(await restarted.pendingAlerts(owner, 'norte', period)).toEqual([global])
    const attempts = await Promise.all([
      restarted.acknowledgeAlert(owner, 'norte', period, global.id),
      budget.acknowledgeAlert(owner, 'sur', period, global.id),
    ])
    expect(attempts.filter(receipt => receipt.changed)).toHaveLength(1)
    expect(await budget.takeAlerts(owner, 'norte', period)).toEqual([])
    expect(await restarted.acknowledgeAlert(owner, 'norte', period, family.id)).toEqual({ changed: false })
    const other = { ...owner, identity: { ...owner.identity, sub: 'admin' } }
    expect(() => budget.pendingAlerts(other, 'norte', period)).toThrow(/propietario/)
    expect(() => budget.acknowledgeAlert(other, 'norte', period, global.id)).toThrow(/propietario/)
  })

  it('descuenta la retención al cambiar el mes y liquida en el mes original', async () => {
    const { store, budget, nextMonth } = await setup()
    await budget.reserve(ana, request('ene', 96))
    nextMonth()
    const restarted = coachBudget(store, () => Date.UTC(2027, 1, 1))
    const february = await restarted.usage(owner, 'norte')
    expect(february.period).toBe('2027-02')
    expect(february.family).toMatchObject({ held: 0, carriedHeld: 96, spent: 0, available: 4 })
    expect(february.global).toEqual(february.family)
    expect((await restarted.reserve(ana, request('demasiado', 5))).start).toBe(false)
    expect((await restarted.reserve(ana, request('feb', 4))).start).toBe(true)
    expect((await restarted.usage(owner, 'norte')).family)
      .toMatchObject({ held: 4, carriedHeld: 96, available: 0 })
    expect((await restarted.availability(juan)).text).toBe(false)
    const closed = await Promise.all([restarted.settle('ene', 91), budget.settle('ene', 91)])
    expect(closed.filter(result => result.changed)).toHaveLength(1)
    expect((await restarted.usage(owner, 'norte')).family)
      .toMatchObject({ spent: 0, held: 4, carriedHeld: 0, available: 96 })
    expect((await coachBudget(store, () => january).usage(owner, 'norte')).family)
      .toMatchObject({ spent: 91, held: 0 })
    expect(await restarted.takeAlerts(owner, 'norte')).toEqual([])
    expect(await restarted.takeAlerts(owner, 'norte', '2027-01')).toHaveLength(2)
    expect(await restarted.reserve(ana, request('ene', 96))).toMatchObject({ start: false, period: '2027-01' })
  })

  it('acumula pendientes de varios meses y conserva el ámbito de cada familia al liberar', async () => {
    const { budget, store, nextMonth } = await setup(150, 100)
    await budget.reserve(ana, request('ene', 75))
    nextMonth()
    expect((await budget.reserve(rosa, request('feb', 65))).start).toBe(true)
    const march = coachBudget(store, () => Date.UTC(2027, 2, 1))
    expect((await march.usage(owner, 'norte')).family)
      .toMatchObject({ held: 0, carriedHeld: 75, spent: 0, available: 25 })
    const south = await march.usage(owner, 'sur')
    expect(south.global).toMatchObject({ held: 0, carriedHeld: 140, spent: 0, available: 10 })
    expect(south.family).toMatchObject({ held: 0, carriedHeld: 65, spent: 0, available: 35 })
    expect((await march.reserve(rosa, request('mar', 11))).start).toBe(false)
    await march.setLimit(owner, { familyId: 'norte' }, 50)
    expect((await march.availability(ana)).text).toBe(false)
    await march.release('ene')
    const after = await march.usage(owner, 'norte')
    expect(after.global).toMatchObject({ carriedHeld: 65, available: 85 })
    expect(after.family).toMatchObject({ carriedHeld: 0, available: 50 })
    expect((await march.usage(owner, 'sur')).family.carriedHeld).toBe(65)
  })

  it('no inicializa un contador sobre un límite preexistente aunque cambie el mes', async () => {
    const store = memoryStore()
    await store.run(async tx => {
      tx.put('coach:limit:global', 100)
      tx.put('coach:usage:2027-01:global', { limit: 100, held: 90, spent: 0 })
    })
    const budget = coachBudget(store, () => Date.UTC(2027, 1, 1))
    await expect(budget.setLimit(owner, 'global', 200)).rejects.toThrow(/contadores/)
    await expect(budget.usage(owner, 'norte')).rejects.toThrow(/contadores/)
    await expect(budget.availability(ana)).rejects.toThrow(/contadores/)
    await expect(budget.reserve(ana, request('feb', 1))).rejects.toThrow(/contadores/)
    await expect(store.run(tx => tx.get('coach:pending:global'))).resolves.toBeUndefined()
    await expect(store.run(tx => tx.get('coach:limit:global'))).resolves.toBe(100)
  })

  it.each([undefined, -1, 9, 10.5])('rechaza un contador familiar inconsistente (%s)', async truncated => {
    const { budget, store, nextMonth } = await setup()
    await budget.reserve(ana, request('ene', 10))
    const key = 'coach:pending:family:norte'
    await store.run(async tx => {
      if (truncated === undefined) tx.remove(key)
      else tx.put(key, truncated)
    })
    await expect(budget.usage(owner, 'norte')).rejects.toThrow(/contadores/)
    nextMonth()
    await expect(budget.release('ene')).rejects.toThrow(/contadores/)
    await expect(budget.settle('ene', 8)).rejects.toThrow(/contadores/)
    await expect(store.run(tx => tx.get('coach:request:ene'))).resolves.toMatchObject({ state: 'held' })
    await expect(store.run(tx => tx.get('coach:pending:global'))).resolves.toBe(10)
  })

  it('ajustar topes no borra el consumo ni duplica el aviso cuando se vuelve a cruzar el umbral', async () => {
    const { budget, nextMonth } = await setup(100, 100)
    await budget.reserve(ana, request('r1', 75))
    await budget.settle('r1', 75)
    await budget.setLimit(owner, { familyId: 'norte' }, 75)
    expect((await budget.availability(juan)).text).toBe(false)
    expect((await budget.availability(rosa)).text).toBe(true)
    expect(await budget.takeAlerts(owner, 'norte')).toEqual([
      expect.objectContaining({ scope: { familyId: 'norte' }, spent: 75, limit: 75 }),
    ])
    await budget.setLimit(owner, { familyId: 'norte' }, 200)
    await budget.setLimit(owner, { familyId: 'norte' }, 90)
    expect((await budget.usage(owner, 'norte')).family.available).toBe(15)
    expect(await budget.takeAlerts(owner, 'norte')).toHaveLength(0)
    nextMonth()
    expect((await budget.usage(owner, 'norte')).family.available).toBe(90)
  })

  it('una instancia nueva conserva la idempotencia y separa una reserva de su consumo real', async () => {
    const { store, budget } = await setup(101, 101)
    const retry = coachBudget(store, () => january)
    await budget.reserve(ana, request('texto', 100))
    expect((await retry.reserve(ana, request('texto', 100))).start).toBe(false)
    await retry.settle('texto', 80)
    expect(await budget.takeAlerts(owner, 'norte')).toEqual([])
    await budget.reserve(ana, request('voz', 1, 'voice'))
    await retry.settle('voz', 1)
    expect(await budget.takeAlerts(owner, 'norte')).toHaveLength(2)
  })

  it('rechaza importes inválidos y mantiene la reserva si el gasto excede el máximo', async () => {
    const { budget } = await setup()
    for (const value of [-1, NaN, Infinity, 0.1, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => budget.setLimit(owner, 'global', value)).toThrow()
      expect(() => budget.reserve(ana, request('r1', value))).toThrow()
      expect(() => budget.settle('r1', value)).toThrow()
    }
    expect(() => budget.reserve(ana, request('r1', 0))).toThrow()
    await budget.reserve(ana, request('r1', 10))
    await expect(budget.settle('r1', 11)).rejects.toThrow(/máximo/)
    await budget.setLimit(owner, 'global', 5)
    expect((await budget.usage(owner, 'norte')).global).toMatchObject({ held: 10, available: 0 })
    await budget.settle('r1', 0)
    expect((await budget.usage(owner, 'norte')).global.available).toBe(5)
  })
})

describe('Conciliación de solicitudes del proveedor', () => {
  const provider = { attemptId: 'envio-a', rateVersion: 'tarifa-a' }
  const reserved = { ...request('proveedor-a', 100), provider }
  const charge = { ...provider, source: 'fixture', evidenceId: 'recibo-a', kind: 'usage', actual: 84 } as const
  const noCharge = { ...provider, source: 'fixture', evidenceId: 'recibo-b', kind: 'noCharge' } as const
  const rate = { modelId: 'fixture.model-v1:0', inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 1_000_000,
    maxInputTokens: 60, maxOutputTokens: 40 }

  it('exige la reserva original para pausar y permite conciliar y consultar otros modelos', async () => {
    const { budget, store } = await setup(300, 300)
    const priced = { ...reserved, provider: { ...provider, rate } }
    await budget.reserve(ana, priced)
    await expect(budget.pauseProvider('sin-reserva', provider)).rejects.toThrow(/reserva/)
    await expect(budget.pauseProvider(reserved.id, { ...provider, rateVersion: 'otra-tarifa' })).rejects.toThrow(/reserva/)
    const other = { ...priced, id: 'proveedor-b', provider: { ...priced.provider, attemptId: 'envio-b' } }
    await expect(budget.reserve(rosa, other)).resolves.toMatchObject({ state: 'held' })
    await Promise.all([budget.pauseProvider(reserved.id, provider), budget.pauseProvider(reserved.id, provider)])
    const next = { ...priced, id: 'proveedor-c', provider: { ...priced.provider, attemptId: 'envio-c' } }
    const restarted = coachBudget(store, () => Date.UTC(2027, 1, 1))
    await restarted.setLimit(owner, 'global', 400)
    await expect(restarted.reserve(rosa, next)).resolves.toMatchObject({ state: 'denied', providerPaused: true })
    await expect(restarted.providerReservation(next.provider.attemptId)).resolves.toBeUndefined()
    await expect(restarted.reconcile(reserved.id, charge)).resolves.toEqual({ changed: true })
    next.provider.rate = { ...rate, modelId: 'fixture.model-v2:0' }
    await expect(restarted.reserve(rosa, { ...next, id: 'proveedor-d' })).resolves.toMatchObject({ state: 'held' })
  })

  it('resuelve la tarifa original por intento tras reiniciar y cambiar el mes', async () => {
    const { budget, store, nextMonth } = await setup(300, 300)
    const priced = { ...reserved, provider: { ...provider, rate: { ...rate } } }
    await budget.reserve(ana, priced)
    priced.provider.rate.inputMicrosPerMillion = 10
    nextMonth()
    const restarted = coachBudget(store, () => Date.UTC(2027, 1, 1))
    const expected = { id: reserved.id, ...provider, rate, period: '2027-01', maximum: 100, reservedAtMs: january }
    await expect(restarted.providerReservation(provider.attemptId)).resolves.toEqual({ ...expected, state: 'held' })
    await expect(restarted.reserve(ana, { ...reserved, provider: { ...provider, rate } }))
      .resolves.toMatchObject({ start: false, period: '2027-01' })
    await expect(restarted.reserve(ana, {
      ...reserved, provider: { ...provider, rate: { ...rate, modelId: 'fixture.model-v2:0' } },
    })).rejects.toThrow(/conflicto/)
    await expect(restarted.reconcile(reserved.id, charge)).resolves.toEqual({ changed: true })
    await expect(restarted.providerReservation(provider.attemptId)).resolves.toEqual({ ...expected, state: 'settled' })
  })

  it('mantiene un solo ticket por intento y detecta una referencia incoherente', async () => {
    const { budget, store } = await setup(300, 300)
    const priced = { ...reserved, provider: { ...provider, rate } }
    const results = await Promise.allSettled([budget.reserve(ana, priced), budget.reserve(ana, { ...priced, id: 'otro' })])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: expect.objectContaining({
      message: 'Identificador de intento en conflicto.',
    }) })
    expect((await budget.usage(owner, 'norte')).family.held).toBe(100)
    await store.run(async tx => { tx.put('coach:attempt:' + provider.attemptId, 'referencia-ajena') })
    await expect(budget.providerReservation(provider.attemptId)).rejects.toThrow(/índice/i)
  })

  it('omite el índice para reservas sin tarifa o denegadas y valida el máximo antes de escribir', async () => {
    const { budget } = await setup(200, 100)
    await budget.reserve(ana, reserved)
    await expect(budget.providerReservation(provider.attemptId)).resolves.toBeUndefined()
    const priced = { ...reserved, id: 'denegado', provider: { ...provider, attemptId: 'sin-cupo', rate } }
    expect(() => budget.reserve(ana, { ...priced, maximum: 99 })).toThrow(/máximo/)
    expect(() => budget.reserve(ana, { ...priced, provider: { ...priced.provider, rate: { ...rate, maxInputTokens: -1 } } }))
      .toThrow(/tarifa/i)
    await expect(budget.reserve(ana, priced)).resolves.toMatchObject({ state: 'denied' })
    await expect(budget.providerReservation(priced.provider.attemptId)).resolves.toBeUndefined()
  })

  it('conserva el intento y la tarifa e impide el cierre sin comprobante', async () => {
    const { budget, store } = await setup()
    expect((await budget.reserve(ana, reserved)).start).toBe(true)
    expect((await budget.reserve(ana, { ...reserved, provider: { ...provider } })).start).toBe(false)
    for (const attempt of [undefined, { ...provider, attemptId: 'envio-b' }, { ...provider, rateVersion: 'tarifa-b' }]) {
      await expect(budget.reserve(ana, { ...reserved, provider: attempt })).rejects.toThrow(/conflicto/)
    }
    const key = 'coach:request:' + reserved.id
    await expect(budget.settle(reserved.id, 80)).rejects.toThrow(/requiere un comprobante/)
    await expect(budget.release(reserved.id)).rejects.toThrow(/requiere un comprobante/)
    expect(await store.run(tx => tx.get(key))).toMatchObject({ provider, state: 'held' })
    expect((await budget.usage(owner, 'norte')).family).toMatchObject({ held: 100, spent: 0 })
  })

  it('guarda el comprobante y cobra en el mes original tras la baja del titular', async () => {
    const { budget, store, nextMonth } = await setup()
    const account = { ...ana }
    await budget.reserve(account, reserved)
    account.status = 'inactive'
    nextMonth()
    expect(() => budget.reserve(account, reserved)).toThrow(/activa/)
    const restarted = coachBudget(store, () => Date.UTC(2027, 1, 1))
    const results = await Promise.all([budget.reconcile(reserved.id, charge), restarted.reconcile(reserved.id, charge)])
    expect(results.filter(result => result.changed)).toHaveLength(1)
    const stored = await store.run(tx => tx.get('coach:request:' + reserved.id))
    expect(stored).toMatchObject({
      provider, receipt: charge, period: '2027-01', familyId: 'norte', state: 'settled', actual: 84,
    })
    const original = await coachBudget(store, () => january).usage(owner, 'norte')
    expect(original.global).toMatchObject({ held: 0, spent: 84, alert: { scope: 'global' } })
    expect(original.family).toMatchObject({ held: 0, spent: 84, alert: { scope: { familyId: 'norte' } } })
    expect((await restarted.usage(owner, 'norte')).family).toMatchObject({ carriedHeld: 0, spent: 0, available: 100 })
    expect((await restarted.usage(owner, 'sur')).family.spent).toBe(0)
    await expect(restarted.settle(reserved.id, 84)).rejects.toThrow(/requiere un comprobante/)
    for (const conflict of [
      { ...charge, actual: 83 }, { ...charge, source: 'otra-fuente' }, { ...charge, evidenceId: 'otro-recibo' }, noCharge,
    ]) {
      await expect(restarted.reconcile(reserved.id, conflict)).rejects.toThrow(/cerró/)
    }
  })

  it('libera con evidencia de no cobro y admite el reintento después de perder el acuse del Store', async () => {
    const { budget, store } = await setup()
    await budget.reserve(ana, reserved)
    const withoutAck = coachBudget({
      async run(fn) {
        await store.run(fn)
        throw new Error('acuse perdido')
      },
    }, () => january)
    await expect(withoutAck.reconcile(reserved.id, noCharge)).rejects.toThrow('acuse perdido')
    const restarted = coachBudget(store, () => january)
    await expect(restarted.reconcile(reserved.id, { ...noCharge })).resolves.toEqual({ changed: false })
    const key = 'coach:request:' + reserved.id
    expect(await store.run(tx => tx.get(key))).toMatchObject({ receipt: noCharge, state: 'released' })
    await expect(restarted.reconcile(reserved.id, { ...charge, actual: 0 })).rejects.toThrow(/cerró/)
    expect((await restarted.usage(owner, 'norte')).global).toMatchObject({ held: 0, spent: 0, available: 100 })
  })

  it('rechaza intentos, tarifas, pruebas e importes incompatibles sin alterar la reserva', async () => {
    const { budget, store } = await setup()
    await budget.reserve(ana, reserved)
    await expect(budget.reconcile(reserved.id, { ...charge, attemptId: 'envio-b' })).rejects.toThrow(/intento/)
    await expect(budget.reconcile(reserved.id, { ...charge, rateVersion: 'tarifa-b' })).rejects.toThrow(/tarifa/)
    await expect(budget.reconcile(reserved.id, { ...charge, actual: 101 })).rejects.toThrow(/máximo/)
    const malformed: ProviderEvidence[] = [
      { ...charge, actual: -1 },
      { ...charge, actual: NaN },
      { ...charge, actual: 0.5 },
      { ...charge, evidenceId: '' },
      { ...charge, source: 'x'.repeat(129) },
      { ...noCharge, actual: 0 } as ProviderEvidence,
    ]
    for (const evidence of malformed) await expect(budget.reconcile(reserved.id, evidence)).rejects.toThrow()
    const key = 'coach:request:' + reserved.id
    expect(await store.run(tx => tx.get(key))).toMatchObject({ state: 'held' })
    expect(await store.run(tx => tx.get(key))).not.toHaveProperty('receipt')
    expect((await budget.usage(owner, 'norte')).family).toMatchObject({ held: 100, spent: 0, available: 0 })
  })

  it('mantiene las solicitudes del laboratorio y las denegadas fuera de la conciliación', async () => {
    const { budget } = await setup()
    await budget.reserve(ana, request('lab', 50))
    expect((await budget.reserve(ana, reserved)).state).toBe('denied')
    expect(() => budget.reserve(ana, { ...reserved, provider: { ...provider, rateVersion: '' } })).toThrow()
    await expect(budget.reserve(ana, { ...reserved, id: 'lab', maximum: 50 })).rejects.toThrow(/conflicto/)
    await expect(budget.reconcile('lab', charge)).rejects.toThrow(/intento/)
    await expect(budget.reconcile(reserved.id, charge)).rejects.toThrow(/reserva/)
    await expect(budget.reconcile('desconocido', charge)).rejects.toThrow(/reserva/)
    await expect(budget.settle('lab', 20)).resolves.toEqual({ changed: true })
  })
})
