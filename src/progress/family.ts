import type { ISODate } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import { medalsOf } from './awards'
import {
  access, belongs, completed, entriesOf, shift, start, totalMinutes, validDate, variation, weights,
} from './core'
import type { AgeEvidence, ProgressData, Reaction, Scope, Support } from './types'

const missing = 'Sin registro'
// Mensajes cerrados para que las reacciones tampoco transporten datos privados.
const supports = new Set<Support>(['👏', '💪', '❤️', '¡Buen trabajo!', '¡Vamos, tú puedes!'])

function validAdultSince(age: number, since: ISODate, today: ISODate) {
  if (!validDate(since) || since > today) return false
  // Descartar evidencia contradictoria. A los 18, por ejemplo, nadie puede
  // acreditar que ya era adulto hace un año. No inventar una fecha alternativa.
  const anniversary = new Date(since + 'T00:00:00Z')
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + age - 17)
  return anniversary > new Date(today + 'T00:00:00Z')
}

function adultWeight(view: AccountView, data: ProgressData, today: ISODate,
  scope: Scope, evidence: readonly AgeEvidence[]) {
  const matches = evidence.filter(item => belongs(item, scope))
  if (matches.length !== 1) return
  const { age, adultSince, ageObservedOn = today } = matches[0]
  if (!Number.isInteger(age) || age < 18 || age > 110) return
  if (scope.profileId === view.snapshot?.profile.id &&
      [view.age, view.snapshot.answers.age].some(value => value !== undefined && value !== age)) return

  // Primero excluir todo el período privado, incluso antes de elegir el primer peso.
  const points = adultSince && validDate(ageObservedOn) && ageObservedOn <= today &&
    validAdultSince(age, adultSince, ageObservedOn)
    ? weights(entriesOf(data, scope, today).filter(item => item.date >= adultSince), 'lb')
    : []
  const initial = points.at(0)
  const current = points.at(-1)
  const monday = start(today, 'week')
  const baseline = points.find(item => item.date === monday)
  function change(from: typeof initial) {
    const comparison = variation(from, current)
    return comparison ? { delta: comparison.delta, direction: comparison.direction } : missing
  }
  return {
    unit: 'lb', initial: initial ? { value: initial.value } : missing,
    current: current ? { value: current.value } : missing,
    thisWeek: change(baseline), sinceStart: change(initial),
  } as const
}

// Se valida el destino de las interacciones a partir del mismo conjunto visible
// al leer y al escribir. Ninguna operación acepta otro perfil como remitente.
function visible(view: AccountView, data: ProgressData, today: ISODate) {
  const { self, family } = access(view, today)
  const monday = start(today, 'week')
  const lastSunday = shift(monday, -1)
  const lastMonthEnd = shift(start(today, 'month'), -1)
  const targets = new Map<string, ISODate>()
  const members = family.members.map(({ id, name }) => {
    const scope = { familyId: family.id, profileId: id }
    function target(kind: 'session' | 'medal', date: ISODate, key: string) {
      const targetId = JSON.stringify([family.id, id, kind, date, key])
      targets.set(targetId, date)
      return targetId
    }
    const done = completed(data, scope, today).filter(session => session.date >= monday)
    const sessions = done.map(({ date, workoutId, title, activeMs }) => ({
      targetId: target('session', date, workoutId), date, title,
      minutes: activeMs === null ? null : activeMs / 60_000,
    }))
    const medals = medalsOf(data, scope, today)
      .filter(item => item.date >= (item.category === 'personOfMonth' ? lastMonthEnd : lastSunday))
      .map(({ date, category }) => ({ targetId: target('medal', date, category), date, category }))
    return { id, name, sessions, count: sessions.length, minutes: totalMinutes(done), medals }
  })
  return { self, monday, members, targets }
}

/** Para guardar por (familia, autor, destino, apoyo). No devuelve el almacén completo. */
export function react(view: AccountView, data: ProgressData, today: ISODate,
  targetId: string, support: Support): Reaction {
  const { self, targets } = visible(view, data, today)
  if (!targets.has(targetId) || !supports.has(support)) throw new Error('Reacción no disponible.')
  return { ...self, date: today, targetId, support }
}

/** Ejecutar en servidor con la vista autenticada, fecha actual y edades de confianza.
 * No aceptar fechas históricas, otra membresía ni pruebas de edad enviadas por el cliente. */
export function familyBoard(view: AccountView, data: ProgressData, today: ISODate,
  evidence: readonly AgeEvidence[]) {
  const { self, monday, members, targets } = visible(view, data, today)
  const reactions = new Map<string, Reaction>()
  for (const { familyId, profileId, targetId, date, support } of data.reactions ?? []) {
    const posted = targets.get(targetId)
    if (familyId !== self.familyId || !members.some(member => member.id === profileId) ||
        !posted || !validDate(date) || date < posted || date > today || !supports.has(support)) continue
    reactions.set(JSON.stringify([profileId, targetId, support]), { familyId, profileId, targetId, date, support })
  }
  function leaders(metric: 'count' | 'minutes') {
    const best = Math.max(0, ...members.map(row => row[metric] ?? 0))
    return best ? members.filter(row => row[metric] === best).map(row => row.id) : []
  }
  return {
    monday, today,
    members: members.map(member => {
      const scope = { familyId: self.familyId, profileId: member.id }
      const weight = adultWeight(view, data, today, scope, evidence)
      return { ...member, ...(weight && { weight }) }
    }),
    leaders: { sessions: leaders('count'), minutes: leaders('minutes') },
    reactions: [...reactions.values()],
  } as const
}
