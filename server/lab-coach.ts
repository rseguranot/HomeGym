// Solo el laboratorio local usa este proveedor y estas tarifas ficticias.
import { coachBudget } from '../src/coach'
import { labProfiles } from '../src/contracts/lab'
import { execute } from './accounts'
import { familyOf, identify } from './accounts/model'
import type { Execute } from './api'
import { parseCoachCommand } from './coach-command'
import { demoCoach } from './demo-coach'
import { Denied, type Access, type Store, type Tx } from './port'

export const labOwner = labProfiles[0]
const limits = { global: 2000, family: 1000 }

export const labExecute: Execute = async (tx, access, cmd) => {
  const result = await execute(tx, access, cmd)
  if (cmd.type === 'createFamily' && result.view.family) {
    // Las dos políticas pertenecen al servidor. Crear otra familia conserva el consumo.
    const budget = coachBudget({ run: (fn) => fn(tx) }, () => access.now)
    const operator = { identity: labOwner, ownerSub: labOwner.sub }
    if (!(await tx.get('lab:coach-configured'))) {
      await budget.setLimit(operator, 'global', limits.global)
      tx.put('lab:coach-configured', true)
    }
    await budget.setLimit(operator, { familyId: result.view.family.id }, limits.family)
  }
  return result
}

export async function labCoach(store: Store, access: Access, body: string, alive: () => boolean) {
  const command = parseCoachCommand(body)
  async function resolve(tx: Tx) {
    if (!alive()) throw new Denied('Vuelve a entrar al laboratorio.', 401)
    const account = await identify(tx, access)
    if (!account || account.status !== 'active') throw new Denied('Necesitas una cuenta activa.')
    const group = await familyOf(tx, account)
    if (!group.members.some((member) => member.id === account.snapshot.profile.id))
      throw new Denied('Ya no perteneces a ese grupo.')
    return account
  }
  const account = await store.run(resolve)
  const guarded: Store = {
    run: (fn) =>
      store.run(async (tx) => {
        const current = await resolve(tx)
        if (
          current.familyId !== account.familyId ||
          current.snapshot.profile.id !== account.snapshot.profile.id ||
          current.snapshot.revision !== account.snapshot.revision
        )
          throw new Denied('Cambió tu perfil. Actualiza antes de continuar.', 409)
        const result = await fn(tx)
        if (!alive()) throw new Denied('Se cerró la sesión.', 401)
        return result
      }),
  }
  const result = await demoCoach(guarded, account, command, access.now)
  if (!alive()) throw new Denied('Se cerró la sesión.', 401)
  return result
}
