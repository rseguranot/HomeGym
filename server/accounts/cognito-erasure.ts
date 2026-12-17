import { randomUUID } from 'node:crypto'
import { Denied, type Tx } from '../port'
import { hash, loginKey } from './model'

export type CognitoErasureIdentity = { poolId: string; username: string; sub: string }
export type CognitoErasureRef = { usernameHash: string; jobId: string }
export type CognitoErasureJob = {
  jobId: string
  poolId: string
  username: string
  expectedSub: string
  createdAt: number
  state: 'pending' | 'checking' | 'submitted'
}
type RevokedSub = CognitoErasureRef & { revokedAt: number }

const pendingKey = 'cognito-delete:pending'
export const maxPendingCognitoErasures = 64
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const digest = /^[a-f0-9]{64}$/
const invalidIdentity = () => new Denied('No se pudo verificar la identidad de la cuenta.', 400)
const conflict = () => new Denied('No se pudo confirmar el estado de la baja.', 409)

export function canonicalCognitoUsername(username: string) {
  if (typeof username !== 'string' || !/^Google_[A-Za-z0-9_-]{1,121}$/i.test(username)) {
    throw invalidIdentity()
  }
  return username.toLowerCase()
}

function checkedPool(poolId: string) {
  if (typeof poolId !== 'string' || poolId.length > 55 || !/^[a-z0-9-]+_[A-Za-z0-9]+$/.test(poolId)) {
    throw invalidIdentity()
  }
  return poolId
}

function canonicalSub(sub: string) {
  if (typeof sub !== 'string' || !uuid.test(sub)) throw invalidIdentity()
  return sub.toLowerCase()
}

const jobKey = (usernameHash: string) => 'cognito-delete:job:' + usernameHash
const usernameHash = (poolId: string, username: string) =>
  hash(JSON.stringify([checkedPool(poolId), canonicalCognitoUsername(username)]))
const revokedKey = (poolId: string, sub: string) =>
  'cognito-delete:revoked:' + hash(JSON.stringify([checkedPool(poolId), canonicalSub(sub)]))

export function cognitoSignupBlockKey(poolId: string, username: string) {
  return jobKey(usernameHash(poolId, username))
}

/** Usar una lectura consistente. La existencia de cualquier fila mantiene la barrera. */
export async function isCognitoSignupBlocked(tx: Pick<Tx, 'get'>, poolId: string, username: string) {
  return await tx.get(cognitoSignupBlockKey(poolId, username)) !== undefined
}

/** Consultar después de verificar el JWT, antes de aceptar el sub como identidad de HomeGym. */
export async function isCognitoSubRevoked(tx: Pick<Tx, 'get'>, poolId: string, sub: string) {
  return await tx.get(revokedKey(poolId, sub)) !== undefined
}

export async function pendingCognitoErasures(tx: Pick<Tx, 'get'>): Promise<CognitoErasureRef[]> {
  const rows = await tx.get<CognitoErasureRef[]>(pendingKey)
  if (rows === undefined) return []
  if (!Array.isArray(rows) || rows.length > maxPendingCognitoErasures ||
      rows.some(row => !row || typeof row.usernameHash !== 'string' || !digest.test(row.usernameHash) ||
        typeof row.jobId !== 'string' || !uuid.test(row.jobId)) ||
      new Set(rows.map(row => row.usernameHash)).size !== rows.length ||
      new Set(rows.map(row => row.jobId)).size !== rows.length) throw conflict()
  return rows
}

/** Selección de solo lectura. El reclamo vuelve a comprobar la generación en su transacción. */
export async function nextPendingCognitoErasure(tx: Pick<Tx, 'get'>, poolId: string) {
  for (const ref of await pendingCognitoErasures(tx)) {
    const job = await tx.get<CognitoErasureJob>(jobKey(ref.usernameHash))
    if (job?.poolId === poolId && job.jobId === ref.jobId && job.state === 'pending') return ref
  }
}

/** Registrar dentro de la misma transacción de baja del perfil, con identidad verificada por el servidor. */
export async function stageCognitoErasure(tx: Tx, identity: CognitoErasureIdentity, now: number): Promise<void> {
  const { poolId, username, sub } = identity
  const expectedSub = canonicalSub(sub)
  const usernameDigest = usernameHash(poolId, username)
  const subKey = revokedKey(poolId, expectedSub)
  if (!Number.isSafeInteger(now) || now < 0) throw conflict()

  const revoked = await tx.get<RevokedSub>(subKey)
  if (revoked !== undefined) {
    // Una retransmisión anterior no puede sustituir una generación nueva.
    if (revoked?.usernameHash !== usernameDigest || typeof revoked.jobId !== 'string' ||
        !uuid.test(revoked.jobId)) throw conflict()
    return
  }

  const key = jobKey(usernameDigest)
  if (await tx.get(key) !== undefined) throw conflict()
  const queue = await pendingCognitoErasures(tx)
  if (queue.some(item => item.usernameHash === usernameDigest)) throw conflict()
  if (queue.length === maxPendingCognitoErasures) {
    throw new Denied('Hay demasiadas bajas pendientes. Inténtalo más tarde.', 503)
  }

  const jobId = randomUUID()
  const ref = { usernameHash: usernameDigest, jobId }
  tx.put(key, { jobId, poolId, username, expectedSub, createdAt: now, state: 'pending' } satisfies CognitoErasureJob)
  tx.put(subKey, { ...ref, revokedAt: now } satisfies RevokedSub)
  tx.put(pendingKey, [...queue, ref])
}

function sameRef(first: CognitoErasureRef, second: CognitoErasureRef) {
  return first.usernameHash === second.usernameHash && first.jobId === second.jobId
}

async function queuedErasure(tx: Tx, ref: CognitoErasureRef) {
  const queue = await pendingCognitoErasures(tx)
  if (!queue.some(item => sameRef(item, ref))) return
  const key = jobKey(ref.usernameHash)
  const job = await tx.get<CognitoErasureJob>(key)
  if (!job || job.jobId !== ref.jobId || usernameHash(job.poolId, job.username) !== ref.usernameHash ||
      canonicalSub(job.expectedSub) !== job.expectedSub) throw conflict()
  const revoked = await tx.get<RevokedSub>(revokedKey(job.poolId, job.expectedSub))
  if (!revoked || !sameRef(revoked, ref)) throw conflict()
  return { key, job, queue }
}

type ErasureClaim =
  | { status: 'claimed'; job: CognitoErasureJob }
  | { status: 'needsReview' | 'skipped' }

/** Incluso un lookup interrumpido deja la generación para revisión. */
export async function claimCognitoErasure(tx: Tx, ref: CognitoErasureRef): Promise<ErasureClaim> {
  const current = await queuedErasure(tx, ref)
  if (!current) return { status: 'skipped' }
  const { key, job } = current
  if (job.state !== 'pending') return { status: 'needsReview' }
  tx.put(key, { ...job, state: 'checking' } satisfies CognitoErasureJob)
  if (await tx.get(loginKey(job.expectedSub)) !== undefined) return { status: 'needsReview' }
  return { status: 'claimed', job }
}

function sameJob(current: CognitoErasureJob, claimed: CognitoErasureJob) {
  return current.jobId === claimed.jobId && current.poolId === claimed.poolId &&
    current.username === claimed.username && current.expectedSub === claimed.expectedSub
}

export async function submitCognitoErasure(
  tx: Tx, ref: CognitoErasureRef, claimed: CognitoErasureJob, observedSub: string,
) {
  const current = await queuedErasure(tx, ref)
  if (!current || current.job.state !== 'checking' || !sameJob(current.job, claimed) ||
      current.job.expectedSub !== canonicalSub(observedSub) ||
      await tx.get(loginKey(current.job.expectedSub)) !== undefined) return false
  tx.put(current.key, { ...current.job, state: 'submitted' } satisfies CognitoErasureJob)
  return true
}

export async function confirmCognitoErasure(
  tx: Tx, ref: CognitoErasureRef, claimed: CognitoErasureJob, state: 'checking' | 'submitted',
) {
  const current = await queuedErasure(tx, ref)
  if (!current || current.job.state !== state || !sameJob(current.job, claimed) ||
      await tx.get(loginKey(current.job.expectedSub)) !== undefined) return false
  tx.remove(current.key)
  tx.put(pendingKey, current.queue.filter(item => !sameRef(item, ref)))
  return true
}
