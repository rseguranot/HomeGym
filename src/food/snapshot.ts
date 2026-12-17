import type { Snapshot } from '../contracts'
import { acceptedFoodAgenda, type AgendaProfile, type FoodAgenda } from './accepted'

export function demoHouseholdId(profileId: string): string {
  if (!profileId.trim()) throw new Error('Falta el perfil de demostración.')
  return `demo:${profileId}`
}

// Solo para la demo local. La vista de un único miembro existe durante esta llamada.
// Las cuentas de E2 deben pasar su vista autorizada directamente a acceptedFoodAgenda.
export function demoFoodAgenda(snapshot: Snapshot, profile?: AgendaProfile): FoodAgenda {
  const { id, name, email } = snapshot.profile
  const householdId = demoHouseholdId(id)
  return acceptedFoodAgenda({
    status: 'active', name, email, snapshot,
    family: {
      id: `demo-family:${id}`, name: 'Demo',
      households: [{ id: householdId, name: 'Hogar de prueba' }],
      members: [{ id, name, householdId, role: 'member' }],
    },
  }, profile)
}
