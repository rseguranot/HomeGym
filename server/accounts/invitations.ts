import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { AccountCommand, AccountView } from '../../src/contracts/accounts'
import { Denied, type Access, type Tx } from '../port'
import {
  accountKey, createAccount, emailKey, familyOf, findAccount, hash, joinFamily, linkAccount,
  loginKey, normalize, observeAdult, requireManager, validateAge, type Account,
} from './model'

type Invitation = NonNullable<AccountView['invitations']>[number] & {
  digest: string
  householdId?: string
}

const outbox = (issuer: string) => 'invites:' + issuer
const recipient = (email: string) => 'recipient:' + hash(email)
const lifetime = 48 * 60 * 60 * 1000
// Una emisión puede limpiar dos listas vencidas sin superar las 90 claves de la transacción.
const maxPending = 32
const unavailable = () => new Denied('Revisa el enlace, su vigencia y la cuenta de Google de la invitación.')

async function releaseRecipients(tx: Tx, issuer: string, rows: Invitation[]) {
  await Promise.all(rows.map(async row => {
    const key = recipient(row.email)
    if (await tx.get<string>(key) === issuer) tx.remove(key)
  }))
}

async function pending(tx: Tx, issuer: string, now: number) {
  const all = await tx.get<Invitation[]>(outbox(issuer)) ?? []
  const live = all.filter(invitation => invitation.expiresAt > now)
  if (live.length !== all.length) {
    await releaseRecipients(tx, issuer, all.filter(row => row.expiresAt <= now))
    tx.put(outbox(issuer), live)
  }
  return live
}

export async function listInvitations(tx: Tx, actor: Account, now: number) {
  return (await pending(tx, actor.snapshot.profile.id, now)).map(({ id, role, email, expiresAt }) =>
    ({ id, role, email, expiresAt }))
}

// El índice del destinatario solo localiza al emisor. El permiso reside en su lista.
export async function discardIncoming(tx: Tx, email: string) {
  const issuer = await tx.get<string>(recipient(email))
  if (!issuer) return
  const rows = await tx.get<Invitation[]>(outbox(issuer))
  if (rows) tx.put(outbox(issuer), rows.filter(row => row.email !== email))
  tx.remove(recipient(email))
}

export async function discardOutgoing(tx: Tx, actor: Account) {
  const issuer = actor.snapshot.profile.id
  const rows = await tx.get<Invitation[]>(outbox(issuer)) ?? []
  await releaseRecipients(tx, issuer, rows)
  tx.remove(outbox(issuer))
}

export async function invite(tx: Tx, access: Access, actor: Account, cmd: Extract<AccountCommand, { type: 'invite' }>) {
  requireManager(actor)
  const email = normalize(cmd.email)
  const issuer = actor.snapshot.profile.id
  let householdId = cmd.householdId
  if (cmd.role === 'admin') {
    if (actor.role !== 'owner') throw new Denied('Solo el propietario puede invitar administradores.')
    if (householdId !== undefined) throw new Denied('Un nuevo administrador tendrá su propio grupo.', 400)
  } else {
    const family = await familyOf(tx, actor)
    householdId ??= family.households[0]?.id
    if (!family.households.some(h => h.id === householdId)) throw new Denied('El hogar no pertenece al grupo.')
    if (family.members.length >= 5) throw new Denied('El grupo ya tiene cinco integrantes.', 409)
  }
  const existing = await findAccount(tx, emailKey(email))
  if (existing && (existing.status !== 'inactive' || existing.role !== cmd.role ||
      (cmd.role === 'member' && existing.familyId !== actor.familyId))) {
    throw new Denied('No se puede emitir esa invitación para esta cuenta.', 409)
  }
  const previous = await tx.get<string>(recipient(email))
  if (previous && previous !== issuer && (await pending(tx, previous, access.now)).some(row => row.email === email)) {
    throw new Denied('Ya existe una invitación vigente para esta cuenta.', 409)
  }
  // Reenviar al mismo correo invalida el enlace anterior sin reservar un cupo.
  const rows = (await pending(tx, issuer, access.now)).filter(row => row.email !== email)
  if (rows.length >= maxPending) {
    throw new Denied('Ya tienes 32 invitaciones pendientes. Revoca una o espera a que venza.', 409)
  }
  const token = randomBytes(32).toString('base64url')
  const row: Invitation = {
    id: randomUUID(), email, role: cmd.role, expiresAt: access.now + lifetime, digest: hash(token),
  }
  if (householdId) row.householdId = householdId
  tx.put(outbox(issuer), [...rows, row])
  tx.put(recipient(email), issuer)
  return token
}

export async function revoke(tx: Tx, actor: Account, id: string, now: number) {
  requireManager(actor)
  const issuer = actor.snapshot.profile.id
  const rows = await pending(tx, issuer, now)
  const found = rows.find(row => row.id === id)
  if (!found) throw unavailable()
  tx.put(outbox(issuer), rows.filter(row => row.id !== id))
  tx.remove(recipient(found.email))
}

export async function acceptInvite(
  tx: Tx, access: Access, actor: Account | undefined, cmd: Extract<AccountCommand, { type: 'acceptInvite' }>,
) {
  const email = normalize(access.identity.email)
  const issuer = await tx.get<string>(recipient(email))
  if (!issuer || (actor && actor.status !== 'inactive')) throw unavailable()
  const rows = await pending(tx, issuer, access.now)
  const row = rows.find(item => item.email === email)
  if (!row || !timingSafeEqual(Buffer.from(row.digest, 'hex'), Buffer.from(hash(cmd.token), 'hex'))) {
    throw unavailable()
  }
  validateAge(cmd.age, row.role, access.allowTeens)
  const sender = await tx.get<Account>(accountKey(issuer))
  if (!sender || sender.status === 'inactive' || sender.role === 'member') throw unavailable()
  // Un correo coincidente no vincula un historial a otro identificador de Google.
  const linked = await tx.get<string>(emailKey(email))
  if (linked !== actor?.snapshot.profile.id || (actor && actor.role !== row.role)) throw unavailable()
  if (actor && actor.snapshot.answers.age !== cmd.age) throw new Denied('La edad no coincide con el perfil.', 409)
  const account = actor ?? createAccount(access.identity, row.role, cmd.age)
  if (row.role === 'member') {
    if (!row.householdId) throw unavailable()
    const family = await familyOf(tx, sender)
    joinFamily(tx, account, family, row.householdId)
  } else {
    if (sender.role !== 'owner' || sender.login !== loginKey(access.ownerSub)) throw unavailable()
    if (account.familyId) {
      const family = await familyOf(tx, account)
      if (family.members.length || !family.households[0]) throw unavailable()
      joinFamily(tx, account, family, family.households[0].id)
    }
  }
  observeAdult(account, access.now)
  linkAccount(tx, account)
  tx.put(outbox(issuer), rows.filter(other => other.id !== row.id))
  tx.remove(recipient(email))
  return account
}
