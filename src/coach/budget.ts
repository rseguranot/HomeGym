import type { Access, Store, Tx } from '../../server/port'
import { activeProfile, validId, type CoachAccount } from './profile'

export type BudgetScope = 'global' | { familyId: string }
export type Conversation = { id: string; channel: 'text' | 'voice'; maximum: number }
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
  state: 'held' | 'denied' | 'settled' | 'released'
  actual?: number
}
export type Reservation = { start: boolean; state: Ticket['state']; period: string }

function requireOwner(access: Owner) {
  if (!access.ownerSub || access.ownerSub === 'UNASSIGNED' || access.identity.sub !== access.ownerSub) {
    throw new Error('Solo el propietario puede administrar el gasto de IA.')
  }
}

function amount(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Importe entero no negativo requerido.')
  return value
}

function scopeKey(scope: BudgetScope) {
  return scope === 'global' ? scope : 'family:' + validId(scope.familyId)
}
const limitKey = (scope: BudgetScope) => 'coach:limit:' + scopeKey(scope)
const usageKey = (scope: BudgetScope, period: string) => 'coach:usage:' + period + ':' + scopeKey(scope)
const ticketKey = (id: string) => 'coach:request:' + validId(id)
const available = (usage: Usage) => Math.max(0, usage.limit - usage.spent - usage.held)

async function readUsage(tx: Tx, scope: BudgetScope, period: string): Promise<Usage> {
  const stored = await tx.get<Usage>(usageKey(scope, period))
  if (stored) return stored
  const limit = await tx.get<number>(limitKey(scope)) ?? 0
  return { limit, held: 0, spent: 0 }
}

function save(tx: Tx, scope: BudgetScope, period: string, usage: Usage) {
  const key = usageKey(scope, period)
  if (!usage.alert && usage.limit > 0 && BigInt(usage.spent) * 5n >= BigInt(usage.limit) * 4n) {
    usage.alert = { id: key, period, scope, spent: usage.spent, limit: usage.limit }
  }
  tx.put(key, usage)
}

async function both(tx: Tx, familyId: string, period: string) {
  const global = await readUsage(tx, 'global', period)
  const family = await readUsage(tx, { familyId }, period)
  return { global, family }
}

/** Todos los importes son microdólares enteros. Solo el servidor liquida o libera solicitudes. */
export function coachBudget(store: Store, clock: () => number = Date.now) {
  const current = () => new Date(clock()).toISOString().slice(0, 7)

  async function finish(id: string, actual?: number) {
    const key = ticketKey(id)
    const state = actual === undefined ? 'released' : 'settled'
    const paid = amount(actual ?? 0)
    const result = await store.run(async tx => {
      const ticket = await tx.get<Ticket>(key)
      if (!ticket || ticket.state === 'denied') throw new Error('La solicitud no tiene reserva.')
      if (ticket.state === state && ticket.actual === actual) return { changed: false }
      if (ticket.state !== 'held') throw new Error('La reserva ya se cerró con otro resultado.')
      if (paid > ticket.maximum) throw new RangeError('El consumo excede el máximo reservado.')
      const { period, familyId } = ticket
      const { global, family } = await both(tx, familyId, period)
      // Dejar validar las revisiones antes de declarar un descuadre ante un cierre simultáneo.
      if (global.held < ticket.maximum || family.held < ticket.maximum) return null
      for (const usage of [global, family]) {
        usage.held -= ticket.maximum
        usage.spent += paid
      }
      save(tx, 'global', period, global)
      save(tx, { familyId }, period, family)
      tx.put(key, { ...ticket, state, actual })
      return { changed: true }
    })
    if (!result) throw new Error('La reserva no coincide con los saldos retenidos.')
    return result
  }

  return {
    setLimit(access: Owner, scope: BudgetScope, limit: number) {
      requireOwner(access)
      amount(limit)
      const period = current()
      return store.run(async tx => {
        const usage = await readUsage(tx, scope, period)
        tx.put(limitKey(scope), limit)
        save(tx, scope, period, { ...usage, limit })
      })
    },

    usage(access: Owner, familyId: string) {
      requireOwner(access)
      const period = current()
      return store.run(async tx => {
        const { global, family } = await both(tx, familyId, period)
        return { period, global: { ...global, available: available(global) },
          family: { ...family, available: available(family) } }
      })
    },

    takeAlerts(access: Owner, familyId: string, period = current()) {
      requireOwner(access)
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new RangeError('Mes inválido.')
      return store.run(async tx => {
        const alerts: BudgetAlert[] = []
        for (const scope of ['global', { familyId }] as const) {
          const usage = await readUsage(tx, scope, period)
          if (usage.alert && !usage.delivered) {
            alerts.push(usage.alert)
            tx.put(usageKey(scope, period), { ...usage, delivered: true })
          }
        }
        return alerts
      })
    },

    availability(account: CoachAccount) {
      const { familyId } = activeProfile(account)
      const period = current()
      return store.run(async tx => {
        const { global, family } = await both(tx, familyId, period)
        const enabled = available(global) > 0 && available(family) > 0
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
      const period = current()
      return store.run<Reservation>(async tx => {
        const prior = await tx.get<Ticket>(key)
        if (prior) {
          if (prior.familyId !== familyId || prior.profileId !== profileId ||
              prior.channel !== channel || prior.maximum !== maximum) {
            throw new Error('Identificador de solicitud en conflicto.')
          }
          return { start: false, state: prior.state, period: prior.period }
        }
        const { global, family } = await both(tx, familyId, period)
        const start = maximum <= available(global) && maximum <= available(family)
        if (start) {
          save(tx, 'global', period, { ...global, held: global.held + maximum })
          save(tx, { familyId }, period, { ...family, held: family.held + maximum })
        }
        const state = start ? 'held' : 'denied'
        tx.put(key, { id, profileId, familyId, channel, maximum, period, state } satisfies Ticket)
        return { start, state, period }
      })
    },

    settle: (id: string, actual: number) => finish(id, amount(actual)),
    release: (id: string) => finish(id),
  }
}
