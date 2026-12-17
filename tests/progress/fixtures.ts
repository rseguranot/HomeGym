import type { AccountView } from '../../src/contracts/accounts'
import type { Activity, AgeEvidence, Scope, WeightUnit } from '../../src/progress'

export const today = '2026-12-16' // miércoles
export const a = { familyId: 'grupo', profileId: 'a' }
export const b = { familyId: 'grupo', profileId: 'b' }
export const c = { familyId: 'grupo', profileId: 'c' }
export const left = { familyId: 'grupo', profileId: 'salió' }
export const other = { familyId: 'otra', profileId: 'a' } // mismo ID en otro grupo
export const ages: readonly AgeEvidence[] = [
  { ...a, age: 29, adultSince: '2020-01-01' },
  { ...b, age: 22, adultSince: '2025-10-01' },
  { ...c, age: 17 },
]

export function account(person = a): AccountView {
  const members = [
    { id: 'a', name: 'Ada', householdId: 'norte', role: 'admin' },
    { id: 'b', name: 'Bea', householdId: 'sur', role: 'member' },
    { id: 'c', name: 'Cris', householdId: 'sur', role: 'member' },
  ] as const
  const { id, name, role } = members.find(item => item.id === person.profileId)!
  const age = ages.find(row => row.profileId === id)!.age
  const email = id + '@example.test'
  return {
    status: 'active', email, name, role, age,
    snapshot: { profile: { id, name, email }, answers: { age }, revision: 1, step: 1 },
    family: {
      id: person.familyId, name: 'Familia de prueba', members: [...members],
      households: [{ id: 'norte', name: 'Norte' }, { id: 'sur', name: 'Sur' }],
    },
  }
}

export function weight(person: Scope, date: string, value: number, unit: WeightUnit = 'lb') {
  return { ...person, date, value, unit, kind: 'weight' } as const
}

export function session(person: Scope, date: string, workoutId: string, minutes = 10): Activity {
  return { ...person, date, workoutId, complete: true, activeMs: minutes * 60_000, title: 'Fuerza y postura' }
}
