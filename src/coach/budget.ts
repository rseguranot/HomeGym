import type { Access, Store, Tx } from '../../server/port'
import { activeProfile, validId, type CoachAccount } from './profile'

export type BudgetScope = 'global' | { familyId: string }
export type ProviderAttempt = { attemptId: string; rateVersion: string }
export type ProviderRate = {
  modelId: string
  inputMicrosPerMillion: number
  outputMicrosPerMillion: number
  maxInputTokens: number
  maxOutputTokens: number
}
export type ProviderEvidence = ProviderAttempt & { source: string; evidenceId: string } & (
  { kind: 'usage'; actual: number } | { kind: 'noCharge' }
)
export type Conversation = {
  id: string
  channel: 'text' | 'voice'
  maximum: number
  provider?: ProviderAttempt & { rate?: ProviderRate }
}
export type BudgetAlert = { id: string; period: string; scope: BudgetScope; spent: number; limit: number }
type Owner = Pick<Access, 'identity' | 'ownerSub'>
type Usage = {
  limit: number
  held: number
  spent: number
  alert?: BudgetAlert
  delivered?: boolean
}
type Ticket = Conversation & {
  familyId: string
  profileId: string
  period: string
  reservedAtMs?: number
  state: 'held' | 'denied' | 'settled' | 'released'
  providerPaused?: true
  actual?: number
  receipt?: ProviderEvidence
}
export type Reservation = { start: boolean; state: Ticket['state']; period: string; providerPaused?: true }

function requireOwner(access: Owner) {
  if (!access.ownerSub || access.ownerSub === 'UNASSIGNED' || access.identity.sub !== access.ownerSub) {
    throw new Error('Solo el propietario puede administrar el gasto de IA.')
  }
}

function amount(value: number) {
  if (!validAmount(value)) throw new RangeError('Importe entero no negativo requerido.')
  return value
}

function validAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function providerAttempt(attempt: ProviderAttempt): ProviderAttempt {
  if (!attempt) throw new Error('Se requiere un intento del proveedor.')
  return { attemptId: validId(attempt.attemptId), rateVersion: validId(attempt.rateVersion) }
}

function providerEvidence(evidence: ProviderEvidence): ProviderEvidence {
  const attempt = providerAttempt(evidence)
  const reference = { ...attempt, source: validId(evidence.source), evidenceId: validId(evidence.evidenceId) }
  if (evidence.kind === 'usage') return { ...reference, kind: 'usage', actual: amount(evidence.actual) }
  if (evidence.kind === 'noCharge' && !Object.hasOwn(evidence, 'actual')) {
    return { ...reference, kind: 'noCharge' }
  }
  throw new Error('Comprobante del proveedor inválido.')
}

function checkedRate(rate: ProviderRate): ProviderRate {
  if (!rate || typeof rate.modelId !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(rate.modelId) ||
      ![rate.inputMicrosPerMillion, rate.outputMicrosPerMillion, rate.maxInputTokens, rate.maxOutputTokens]
        .every(value => validAmount(value) && value > 0)) {
    throw new Error('Tarifa del proveedor inválida.')
  }
  const { modelId, inputMicrosPerMillion, outputMicrosPerMillion, maxInputTokens, maxOutputTokens } = rate
  return { modelId, inputMicrosPerMillion, outputMicrosPerMillion, maxInputTokens, maxOutputTokens }
}

export function providerCost(rate: ProviderRate, inputTokens: number, outputTokens: number) {
  const input = BigInt(amount(inputTokens)) * BigInt(rate.inputMicrosPerMillion)
  const output = BigInt(amount(outputTokens)) * BigInt(rate.outputMicrosPerMillion)
  return amount(Number((input + output + 999_999n) / 1_000_000n))
}

function sameAttempt(first?: ProviderAttempt, second?: ProviderAttempt) {
  if (!first || !second) return first === second
  return first.attemptId === second.attemptId && first.rateVersion === second.rateVersion
}

function sameRate(first?: ProviderRate, second?: ProviderRate) {
  if (!first || !second) return first === second
  return first.modelId === second.modelId && first.inputMicrosPerMillion === second.inputMicrosPerMillion &&
    first.outputMicrosPerMillion === second.outputMicrosPerMillion && first.maxInputTokens === second.maxInputTokens &&
    first.maxOutputTokens === second.maxOutputTokens
}

function sameReceipt(first?: ProviderEvidence, second?: ProviderEvidence) {
  if (!first || !second) return first === second
  return first.kind === second.kind && first.source === second.source &&
    first.evidenceId === second.evidenceId && sameAttempt(first, second) &&
    (first.kind === 'noCharge' || (second.kind === 'usage' && first.actual === second.actual))
}

function scopeKey(scope: BudgetScope) {
  return scope === 'global' ? scope : 'family:' + validId(scope.familyId)
}
const limitKey = (scope: BudgetScope) => 'coach:limit:' + scopeKey(scope)
const usageKey = (scope: BudgetScope, period: string) => 'coach:usage:' + period + ':' + scopeKey(scope)
const pendingKey = (scope: BudgetScope) => 'coach:pending:' + scopeKey(scope)
const ticketKey = (id: string) => 'coach:request:' + validId(id)
const attemptKey = (id: string) => 'coach:attempt:' + validId(id)
const providerPauseKey = (modelId: string) => 'coach:provider-pause:' + modelId

function alertKeys(familyId: string, period: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new RangeError('Mes inválido.')
  return [usageKey('global', period), usageKey({ familyId }, period)]
}

type Balance = { usage: Usage; pending: number }

function available({ usage, pending }: Balance) {
  return Math.max(0, usage.limit - usage.spent - pending)
}

async function readBalance(tx: Tx, scope: BudgetScope, period: string): Promise<Balance | null> {
  const stored = await tx.get<Usage>(usageKey(scope, period))
  const baseline = await tx.get<number>(limitKey(scope))
  const pending = await tx.get<number>(pendingKey(scope))
  // El primer límite establece el contador. Un límite anterior sin contador
  // puede tener reservas de cualquier mes y requiere revisión explícita.
  if (baseline === undefined && pending === undefined && stored === undefined) {
    return { usage: { limit: 0, held: 0, spent: 0 }, pending: 0 }
  }
  if (!validAmount(baseline) || !validAmount(pending)) return null
  const usage = stored === undefined ? { limit: baseline, held: 0, spent: 0 } : stored
  if (!usage || !validAmount(usage.limit) || !validAmount(usage.spent) ||
      !validAmount(usage.held) || pending < usage.held) return null
  return { usage, pending }
}

function save(tx: Tx, scope: BudgetScope, period: string, usage: Usage) {
  const key = usageKey(scope, period)
  if (!usage.alert && usage.limit > 0 && BigInt(usage.spent) * 5n >= BigInt(usage.limit) * 4n) {
    usage.alert = { id: key, period, scope, spent: usage.spent, limit: usage.limit }
  }
  tx.put(key, usage)
}

async function both(tx: Tx, familyId: string, period: string) {
  const global = await readBalance(tx, 'global', period)
  const family = await readBalance(tx, { familyId }, period)
  if (!global || !family || global.usage.held < family.usage.held ||
      global.pending - global.usage.held < family.pending - family.usage.held) return null
  return { global, family }
}

function summarize(balance: Balance) {
  return { ...balance.usage, carriedHeld: balance.pending - balance.usage.held,
    available: available(balance) }
}

function adjust(tx: Tx, scope: BudgetScope, period: string, balance: Balance, held: number, spent = 0) {
  tx.put(pendingKey(scope), balance.pending + held)
  save(tx, scope, period, { ...balance.usage, held: balance.usage.held + held,
    spent: balance.usage.spent + spent })
}

/** Todos los importes son microdólares enteros. Solo el servidor liquida o libera solicitudes. */
export function coachBudget(store: Store, clock: () => number = Date.now) {
  const current = (now = clock()) => new Date(now).toISOString().slice(0, 7)

  function alertsFor(access: Owner, familyId: string, period: string, acknowledge: boolean) {
    requireOwner(access)
    const keys = alertKeys(familyId, period)
    return store.run(async tx => {
      const alerts: BudgetAlert[] = []
      for (const key of keys) {
        const usage = await tx.get<Usage>(key)
        if (usage?.alert && !usage.delivered) {
          alerts.push(usage.alert)
          if (acknowledge) tx.put(key, { ...usage, delivered: true })
        }
      }
      return alerts
    })
  }

  async function checked<T>(fn: (tx: Tx) => Promise<T | null>): Promise<T> {
    // Store debe validar las revisiones antes de confirmar un descuadre.
    const result = await store.run(fn)
    if (result === null) throw new Error('Los contadores de reservas no coinciden con los saldos retenidos.')
    return result
  }

  async function finish(id: string, actual?: number, receipt?: ProviderEvidence) {
    const key = ticketKey(id)
    const state = actual === undefined ? 'released' : 'settled'
    const paid = amount(actual ?? 0)
    return checked(async tx => {
      const ticket = await tx.get<Ticket>(key)
      if (!ticket || ticket.state === 'denied') throw new Error('La solicitud no tiene reserva.')
      if (ticket.provider !== undefined && !receipt) {
        throw new Error('La reserva del proveedor requiere un comprobante.')
      }
      if (receipt && !sameAttempt(ticket.provider, receipt)) {
        throw new Error('El comprobante no corresponde al intento y la tarifa de la reserva.')
      }
      if (ticket.state === state && ticket.actual === actual && sameReceipt(ticket.receipt, receipt)) {
        return { changed: false }
      }
      if (ticket.state !== 'held') throw new Error('La reserva ya se cerró con otro resultado.')
      if (paid > ticket.maximum) throw new RangeError('El consumo excede el máximo reservado.')
      const { period, familyId } = ticket
      const balances = await both(tx, familyId, period)
      if (!balances || balances.global.usage.held < ticket.maximum ||
          balances.family.usage.held < ticket.maximum) return null
      adjust(tx, 'global', period, balances.global, -ticket.maximum, paid)
      adjust(tx, { familyId }, period, balances.family, -ticket.maximum, paid)
      tx.put(key, { ...ticket, state, actual, ...(receipt && { receipt }) })
      return { changed: true }
    })
  }

  return {
    setLimit(access: Owner, scope: BudgetScope, limit: number) {
      requireOwner(access)
      amount(limit)
      const period = current()
      return checked(async tx => {
        const balance = await readBalance(tx, scope, period)
        if (!balance) return null
        tx.put(limitKey(scope), limit)
        tx.put(pendingKey(scope), balance.pending)
        save(tx, scope, period, { ...balance.usage, limit })
      })
    },

    usage(access: Owner, familyId: string) {
      requireOwner(access)
      const period = current()
      return checked(async tx => {
        const balances = await both(tx, familyId, period)
        if (!balances) return null
        return { period, global: summarize(balances.global), family: summarize(balances.family) }
      })
    },

    pendingAlerts(access: Owner, familyId: string, period = current()) {
      return alertsFor(access, familyId, period, false)
    },

    acknowledgeAlert(access: Owner, familyId: string, period: string, alertId: string) {
      requireOwner(access)
      if (!alertKeys(familyId, period).includes(alertId)) throw new Error('El aviso no pertenece al ámbito y mes indicados.')
      return store.run(async tx => {
        const usage = await tx.get<Usage>(alertId)
        if (usage?.alert?.id !== alertId || usage.delivered) return { changed: false }
        tx.put(alertId, { ...usage, delivered: true })
        return { changed: true }
      })
    },

    takeAlerts(access: Owner, familyId: string, period = current()) {
      return alertsFor(access, familyId, period, true)
    },

    availability(account: CoachAccount) {
      const { familyId } = activeProfile(account)
      const period = current()
      return checked(async tx => {
        const balances = await both(tx, familyId, period)
        if (!balances) return null
        const enabled = available(balances.global) > 0 && available(balances.family) > 0
        return { text: enabled, voice: enabled, savedPlans: true as const }
      })
    },

    reserve(account: CoachAccount, request: Conversation): Promise<Reservation> {
      const { profileId, familyId } = activeProfile(account)
      const { id, maximum, channel } = request
      const key = ticketKey(id)
      if (!amount(maximum) || (channel !== 'text' && channel !== 'voice')) {
        throw new RangeError('Se requiere un máximo positivo para texto o voz.')
      }
      const attempt = request.provider
      const rate = attempt?.rate === undefined ? undefined : checkedRate(attempt.rate)
      const provider = attempt === undefined ? undefined : { ...providerAttempt(attempt), ...(rate && { rate }) }
      if (rate && maximum !== providerCost(rate, rate.maxInputTokens, rate.maxOutputTokens)) {
        throw new RangeError('El máximo reservado no coincide con la tarifa del intento.')
      }
      const reservedAtMs = clock()
      if (rate && !validAmount(reservedAtMs)) throw new RangeError('Fecha de reserva inválida.')
      const period = current(reservedAtMs)
      return checked<Reservation>(async tx => {
        const prior = await tx.get<Ticket>(key)
        if (prior) {
          if (prior.familyId !== familyId || prior.profileId !== profileId ||
              prior.channel !== channel || prior.maximum !== maximum || !sameAttempt(prior.provider, provider) ||
              !sameRate(prior.provider?.rate, rate)) {
            throw new Error('Identificador de solicitud en conflicto.')
          }
          return { start: false, state: prior.state, period: prior.period, ...(prior.providerPaused && { providerPaused: true }) }
        }
        const balances = await both(tx, familyId, period)
        if (!balances) return null
        const { global, family } = balances
        const providerPaused = rate && await tx.get(providerPauseKey(rate.modelId)) !== undefined
        const start = !providerPaused && maximum <= available(global) && maximum <= available(family)
        if (start) {
          if (provider?.rate) {
            const index = attemptKey(provider.attemptId)
            if (await tx.get(index) !== undefined) throw new Error('Identificador de intento en conflicto.')
            tx.put(index, id)
          }
          adjust(tx, 'global', period, global, maximum)
          adjust(tx, { familyId }, period, family, maximum)
        }
        const state = start ? 'held' : 'denied'
        tx.put(key, { id, profileId, familyId, channel, maximum, period, state,
          ...(providerPaused && { providerPaused: true }),
          ...(provider && { provider }), ...(start && rate && { reservedAtMs }) } satisfies Ticket)
        return { start, state, period, ...(providerPaused && { providerPaused: true }) }
      })
    },

    // El adaptador interno pausa el modelo a partir de un intento reservado y verificado.
    pauseProvider(id: string, attempt: ProviderAttempt) {
      const key = ticketKey(id)
      const expected = providerAttempt(attempt)
      return store.run(async tx => {
        const ticket = await tx.get<Ticket>(key)
        if (!ticket || ticket.id !== id || ticket.state === 'denied' || !ticket.provider?.rate ||
            !sameAttempt(ticket.provider, expected) || await tx.get(attemptKey(expected.attemptId)) !== id) {
          throw new Error('La pausa no corresponde a una reserva del proveedor.')
        }
        const mark = providerPauseKey(checkedRate(ticket.provider.rate).modelId)
        if (await tx.get(mark) !== undefined) return
        tx.put(mark, expected)
      })
    },

    // Solo para conciliación interna con evidencia previamente autenticada.
    providerReservation(attemptId: string) {
      const index = attemptKey(attemptId)
      return store.run(async tx => {
        const id = await tx.get<string>(index)
        if (id === undefined) return undefined
        const ticket = await tx.get<Ticket>(ticketKey(id))
        if (!ticket || ticket.id !== id || ticket.provider?.attemptId !== attemptId ||
            !ticket.provider.rate || ticket.state === 'denied') throw new Error('Índice de intento incoherente.')
        const rate = checkedRate(ticket.provider.rate)
        if (providerCost(rate, rate.maxInputTokens, rate.maxOutputTokens) !== ticket.maximum) {
          throw new Error('La tarifa guardada no coincide con la reserva.')
        }
        const { reservedAtMs } = ticket
        if (reservedAtMs !== undefined && (!validAmount(reservedAtMs) ||
            !Number.isFinite(new Date(reservedAtMs).getTime()) || current(reservedAtMs) !== ticket.period)) {
          throw new Error('La fecha guardada no coincide con el período de la reserva.')
        }
        return { id, ...providerAttempt(ticket.provider), rate, maximum: ticket.maximum, period: ticket.period,
          state: ticket.state, ...(reservedAtMs !== undefined && { reservedAtMs }) }
      })
    },

    settle: (id: string, actual: number) => finish(id, amount(actual)),
    release: (id: string) => finish(id),
    // Recibe comprobantes verificados por el servidor. Los ámbitos salen del ticket original.
    async reconcile(id: string, evidence: ProviderEvidence) {
      const receipt = providerEvidence(evidence)
      return finish(id, receipt.kind === 'usage' ? receipt.actual : undefined, receipt)
    },
  }
}
