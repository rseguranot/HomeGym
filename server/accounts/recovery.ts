import { randomUUID } from 'node:crypto'
import type { AccountView } from '../../src/contracts/accounts'
import { Denied, type Access, type Tx } from '../port'
import { discardIncoming } from './invitations'
import { emailKey, findAccount, linkAccount, loginKey, normalize, unlinkAccount, type Account } from './model'

type Recovery = NonNullable<AccountView['recoveries']>[number] & {
  profileId: string
  newLogin: string
  expiresAt: number
}

const queue = 'accounts:recoveries'
const lifetime = 7 * 24 * 60 * 60 * 1000
const maxPending = 64

async function pending(tx: Tx, now: number) {
  const rows = await tx.get<Recovery[]>(queue) ?? []
  const live = rows.filter(row => row.expiresAt > now)
  if (live.length !== rows.length) tx.put(queue, live)
  return live
}

export async function listRecoveries(tx: Tx, now: number) {
  return (await pending(tx, now)).map(({ id, previousEmail, newEmail }) => ({ id, previousEmail, newEmail }))
}

export async function clearRecoveries(tx: Tx, account: Account, now: number) {
  const { id, email } = account.snapshot.profile
  const current = await pending(tx, now)
  const remaining = current.filter(item =>
    item.profileId !== id && item.newLogin !== account.login && item.newEmail !== email)
  if (remaining.length !== current.length) tx.put(queue, remaining)
}

export async function requestRecovery(tx: Tx, access: Access, previous: string) {
  const newEmail = normalize(access.identity.email)
  const previousEmail = normalize(previous)
  if (previousEmail === newEmail || await tx.get(emailKey(newEmail))) {
    throw new Denied('Usa una cuenta de Google nueva para solicitar la recuperación.')
  }
  const newLogin = loginKey(access.identity.sub)
  const rows = await pending(tx, access.now)
  const others = rows.filter(row => row.newLogin !== newLogin)
  if (others.length >= maxPending) {
    throw new Denied('Hay demasiadas solicitudes de recuperación pendientes. Inténtalo más tarde.', 409)
  }
  const target = await findAccount(tx, emailKey(previousEmail))
  // La respuesta al solicitante no revela si el correo anterior existe.
  if (!target || target.role === 'owner') return
  if (rows.some(row => row.newLogin === newLogin && row.previousEmail === previousEmail && row.newEmail === newEmail)) return
  const request: Recovery = {
    id: randomUUID(), profileId: target.snapshot.profile.id, newLogin, previousEmail, newEmail, expiresAt: access.now + lifetime,
  }
  tx.put(queue, [...others, request])
}

export async function approveRecovery(tx: Tx, access: Access, requestId: string, identityChecked: boolean) {
  if (access.identity.sub !== access.ownerSub || identityChecked !== true) {
    throw new Denied('El propietario debe verificar la identidad antes de autorizar la recuperación.')
  }
  const request = (await pending(tx, access.now)).find(item => item.id === requestId)
  if (!request) throw new Denied('La solicitud de recuperación ya no está disponible.', 409)
  const { newLogin, newEmail, previousEmail, profileId } = request
  const target = await findAccount(tx, emailKey(previousEmail))
  if (!target || target.role === 'owner' || target.snapshot.profile.id !== profileId ||
      newLogin === loginKey(access.ownerSub) || await tx.get(newLogin) || await tx.get(emailKey(newEmail))) {
    throw new Denied('La vinculación cambió. Se necesita una nueva verificación.', 409)
  }
  await discardIncoming(tx, previousEmail)
  await discardIncoming(tx, newEmail)
  unlinkAccount(tx, target)
  target.login = newLogin
  target.snapshot.profile.email = newEmail
  // No se modifica la membresía, ni se vuelve a ocupar un cupo.
  linkAccount(tx, target)
  await clearRecoveries(tx, target, access.now)
}
