import type { Store } from '../port'
import {
  claimCognitoErasure, confirmCognitoErasure, submitCognitoErasure, type CognitoErasureRef,
} from './cognito-erasure'

export interface CognitoErasureTransport {
  lookup(poolId: string, username: string): Promise<{ kind: 'found'; sub: string } | { kind: 'absent' }>
  delete(poolId: string, username: string): Promise<'deleted' | 'absent'>
}

export type CognitoErasureOutcome = { status: 'closed' | 'needsReview' | 'skipped' }

/** Ejecutar solo con la barrera de alta activa y un transporte de un único envío por llamada. */
export async function runCognitoErasure(
  store: Store, transport: CognitoErasureTransport, ref: CognitoErasureRef,
): Promise<CognitoErasureOutcome> {
  try {
    const generation = { usernameHash: ref.usernameHash, jobId: ref.jobId }
    const claim = await store.run(tx => claimCognitoErasure(tx, generation))
    if (claim.status !== 'claimed') return { status: claim.status }
    const { job } = claim
    const { poolId, username } = job
    const observed = await transport.lookup(poolId, username)
    if (observed.kind === 'absent') {
      const closed = await store.run(tx => confirmCognitoErasure(tx, generation, job, 'checking'))
      return { status: closed ? 'closed' : 'needsReview' }
    }
    if (observed.kind !== 'found' ||
        !await store.run(tx => submitCognitoErasure(tx, generation, job, observed.sub))) {
      return { status: 'needsReview' }
    }
    const result = await transport.delete(poolId, username)
    if (result !== 'deleted' && result !== 'absent') return { status: 'needsReview' }
    const closed = await store.run(tx => confirmCognitoErasure(tx, generation, job, 'submitted'))
    return { status: closed ? 'closed' : 'needsReview' }
  } catch {
    // Una excepción de transporte o Store no autoriza ni un reenvío ni quitar la barrera.
    return { status: 'needsReview' }
  }
}
