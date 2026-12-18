import { createHash, randomUUID } from 'node:crypto'
import type { AccountView, Identity, Role } from '../../src/contracts/accounts'
import type { Snapshot } from '../../src/contracts'
import { Denied, type Access, type Tx } from '../port'

export type Family = NonNullable<AccountView['family']>
export interface Account {
  adultObservedOn?: string
  reminders?: import('../../src/contracts/accounts').ReminderSettings
  // Solo identificadores de la semana activa. No conservar el dispositivo después del relevo.
  startedWorkouts?: string[]
  reservations?: { workoutId: string; holder: string; expiresAt: number }[]
  weightUnit?: AccountView['weightUnit']
  login: string
  role: Role
  status: 'needsFamily' | 'active' | 'inactive'
  familyId?: string
  snapshot: Snapshot
}

export const normalize = (email: string) => email.trim().toLowerCase()
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const loginKey = (sub: string) => 'login:' + hash(sub)
export const emailKey = (email: string) => 'email:' + hash(normalize(email))
export const accountKey = (id: string) => 'account:' + id
export const familyKey = (id: string) => 'family:' + id

const familyCalendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
})

export const familyDate = (now: number) => familyCalendar.format(now)

export function observeAdult(account: Account, now: number) {
  const age = account.snapshot.answers.age
  if (account.adultObservedOn !== undefined || age === undefined || !Number.isInteger(age) || age < 18 || age > 110)
    return false
  account.adultObservedOn = familyDate(now)
  return true
}

export function createAccount(identity: Identity, role: Role, age?: number): Account {
  const profile = { id: randomUUID(), email: normalize(identity.email), name: identity.name }
  return {
    login: loginKey(identity.sub),
    role,
    status: 'needsFamily',
    snapshot: { profile, answers: age === undefined ? {} : { age }, step: age === undefined ? 0 : 1, revision: 0 },
  }
}

export function linkAccount(tx: Tx, account: Account) {
  const { id, email } = account.snapshot.profile
  tx.put(account.login, id)
  tx.put(emailKey(email), id)
  tx.put(accountKey(id), account)
}

export function unlinkAccount(tx: Tx, account: Account) {
  tx.remove(account.login)
  tx.remove(emailKey(account.snapshot.profile.email))
}

export async function findAccount(tx: Pick<Tx, 'get'>, index: string) {
  const id = await tx.get<string>(index)
  if (!id) return undefined
  const account = await tx.get<Account>(accountKey(id))
  if (!account || account.snapshot.profile.id !== id) throw new Denied('No se pudo localizar el perfil.', 409)
  return account
}

async function identityRecord(tx: Pick<Tx, 'get'>, access: Access) {
  const { identity, ownerSub } = access
  const email = normalize(identity.email)
  if (!identity.sub || !ownerSub || !email) throw new Denied('Vuelve a iniciar sesión.', 401)
  const login = loginKey(identity.sub)
  const actor = await findAccount(tx, login)
  const owner = identity.sub === ownerSub
  const configured = owner ? await tx.get<string>('accounts:owner') : undefined
  // Un cambio accidental de configuración no debe crear un segundo propietario.
  if (configured && configured !== login) throw new Denied('Revisa la configuración del propietario.', 409)
  if (actor && (actor.login !== login || (actor.role === 'owner') !== owner ||
      actor.snapshot.profile.email !== email)) {
    throw new Denied('Revisa la cuenta de Google utilizada.')
  }
  return { actor, owner, configured, login }
}

/** Resuelve una cuenta ya vinculada, sin consultar el índice de correo ni inicializar datos. */
export async function identifyExisting(tx: Pick<Tx, 'get'>, access: Access): Promise<Account | undefined> {
  const { actor, owner, configured, login } = await identityRecord(tx, access)
  return owner && configured !== login ? undefined : actor
}

export async function identify(tx: Tx, access: Access) {
  const { actor, owner, configured, login } = await identityRecord(tx, access)
  if (owner && !configured) tx.put('accounts:owner', login)
  if (actor) return actor
  if (!owner) return undefined
  if (await tx.get(emailKey(access.identity.email))) throw new Denied('Revisa la vinculación de la cuenta propietaria.', 409)
  const initial = createAccount(access.identity, 'owner')
  linkAccount(tx, initial)
  return initial
}

export function validateAge(age: number, role: Role, allowTeens: boolean) {
  if (!Number.isInteger(age) || age < 15 || age > 110) {
    throw new Denied('La edad debe estar entre 15 y 110 años cumplidos.', 400)
  }
  if (age < 18 && role !== 'member') throw new Denied('Para administrar un grupo debes tener al menos 18 años.')
  if (age < 18 && !allowTeens) throw new Denied('El acceso para adolescentes todavía no está habilitado.')
}

export async function familyOf(tx: Tx, actor: Account): Promise<Family> {
  const family = actor.familyId && await tx.get<Family>(familyKey(actor.familyId))
  if (!family || family.id !== actor.familyId) throw new Denied('El grupo familiar no está disponible.')
  return family
}

export function requireManager(actor: Account) {
  if (actor.role === 'member' || actor.status === 'inactive') {
    throw new Denied('Solo quien administra el grupo puede realizar esta acción.')
  }
}

export function joinFamily(tx: Tx, actor: Account, family: Family, householdId: string) {
  if (actor.familyId && actor.familyId !== family.id) throw new Denied('El perfil pertenece a otro grupo.')
  if (!family.households.some(h => h.id === householdId)) throw new Denied('El hogar no pertenece al grupo.')
  if (family.members.length >= 5) throw new Denied('El grupo ya tiene cinco integrantes.', 409)
  const { id, name } = actor.snapshot.profile
  if (family.members.some(member => member.id === id)) throw new Denied('Ya perteneces al grupo.', 409)
  family.members.push({ id, name, householdId, role: actor.role })
  actor.familyId = family.id
  actor.status = 'active'
  tx.put(familyKey(family.id), family)
}
