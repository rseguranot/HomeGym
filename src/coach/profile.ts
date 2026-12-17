import type { Account } from '../../server/accounts/model'

// Proyección de la cuenta resuelta por el servidor, nunca un perfil elegido en la petición.
export type CoachAccount = Pick<Account, 'status' | 'familyId'> & {
  snapshot: { profile: { id: string } }
}

export function validId(id: string) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('Identificador inválido.')
  return id
}

export function activeProfile(account: CoachAccount) {
  if (account.status !== 'active' || !account.familyId) throw new Error('Se requiere una cuenta activa.')
  return { familyId: validId(account.familyId), profileId: validId(account.snapshot.profile.id) }
}
