import type { Action, Snapshot } from './index'
export type Role = 'owner' | 'admin' | 'member'
export interface Identity {
  sub: string
  email: string
  name: string
}
export type AccountCommand =
  | { type: 'view' }
  | { type: 'createFamily'; name: string; household: string }
  | { type: 'invite'; email: string; role: 'admin' | 'member'; householdId?: string }
  | { type: 'revoke'; invitationId: string }
  | { type: 'acceptInvite'; token: string; age: number }
  | { type: 'addHousehold'; name: string }
  | { type: 'move'; memberId: string; householdId: string }
  | { type: 'leave'; confirm: true }
  | { type: 'export' }
  | { type: 'delete'; confirm: true }
  | { type: 'requestRecovery'; previousEmail: string }
  | { type: 'approveRecovery'; requestId: string; identityChecked: true }
  | { type: 'planner'; revision: number; action: Action; timeZone?: string }
export interface AccountView {
  status: 'invitedOnly' | 'active' | 'inactive' | 'needsFamily'
  role?: Role
  email: string
  name: string
  age?: number
  snapshot?: Snapshot
  family?: {
    id: string
    name: string
    households: { id: string; name: string }[]
    members: { id: string; name: string; householdId: string; role: Role }[]
  }
  invitations?: { id: string; email: string; expiresAt: number; role: 'admin' | 'member' }[]
  recoveries?: { id: string; previousEmail: string; newEmail: string }[]
}
export interface AccountResult {
  view: AccountView
  invitationToken?: string
  exported?: unknown
}
