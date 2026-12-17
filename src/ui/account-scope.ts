import type { AccountView, Role } from '../contracts/accounts'

export interface AccountScope {
  readonly profileId: string
  readonly familyId: string
  readonly householdId: string
  readonly role: Role
}

export type AccountViewScope =
  | { kind: 'confirmed'; scope: AccountScope }
  | { kind: 'public'; status: Exclude<AccountView['status'], 'active'> }
  | { kind: 'invalid' }

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim()
}

/** Clasifica una vista recibida del servidor antes de mostrar datos del grupo. */
export function classifyAccountView(view: AccountView): AccountViewScope {
  const { status, snapshot, family, role } = view
  if (status === 'invitedOnly' || status === 'needsFamily' || status === 'inactive') {
    // El servidor omite el plan y la familia en estas vistas.
    if (snapshot !== undefined || family !== undefined) return { kind: 'invalid' }
    return { kind: 'public', status }
  }

  const profileId = snapshot?.profile?.id
  if (status !== 'active' || !validId(profileId) || !family || !validId(family.id) ||
      !Array.isArray(family.members) || !Array.isArray(family.households) ||
      (role !== 'owner' && role !== 'admin' && role !== 'member')) {
    return { kind: 'invalid' }
  }

  const matches = family.members.filter(member => member?.id === profileId)
  const member = matches[0]
  if (matches.length !== 1 || member.role !== role || !validId(member.householdId)) {
    return { kind: 'invalid' }
  }
  const householdId = member.householdId
  if (family.households.filter(household => household?.id === householdId).length !== 1) {
    return { kind: 'invalid' }
  }

  return { kind: 'confirmed', scope: { profileId, familyId: family.id, householdId, role } }
}

export function sameAccountScope(left: AccountScope, right: AccountScope): boolean {
  return left.profileId === right.profileId && left.familyId === right.familyId &&
    left.householdId === right.householdId && left.role === right.role
}
