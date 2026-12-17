import type { CoachAccount } from '../../src/coach'

export const owner = {
  ownerSub: 'propietario',
  identity: { sub: 'propietario', email: 'prueba@example.test', name: 'Ejemplo' },
}
export function account(familyId: string, id: string): CoachAccount {
  return { familyId, status: 'active', snapshot: { profile: { id } } }
}
export const ana = account('norte', 'a')
export const juan = account('norte', 'b')
export const rosa = account('sur', 'c')
