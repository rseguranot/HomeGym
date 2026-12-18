// Solo el laboratorio local usa este proveedor y estas tarifas ficticias.
import { coachBudget } from '../src/coach'
import type { CoachResult, LabBalance, LabBudget, LabBudgetFamily } from '../src/contracts/coach'
import { labProfiles } from '../src/contracts/lab'
import { buildFoodPlan } from '../src/integration/food-plan'
import { execute } from './accounts'
import { familyKey, familyOf, identify, type Family } from './accounts/model'
import { routinePreview } from './accounts/routine-preview'
import type { Execute } from './api'
import { parseCoachCommand } from './coach-command'
import { demoCoach } from './demo-coach'
import { Denied, type Access, type Store, type Tx } from './port'

export const labOwner = labProfiles[0]
const limits = { global: 2000, family: 1000 }
const budgetFamilyIndex = 'lab:budget-families'

async function budgetFamilies(tx: Tx): Promise<Pick<LabBudgetFamily, 'id' | 'name'>[]> {
  const ids = await tx.get<string[]>(budgetFamilyIndex) ?? []
  const families: Pick<LabBudgetFamily, 'id' | 'name'>[] = []
  for (const id of ids) {
    const family = await tx.get<Family>(familyKey(id))
    if (family?.id === id) families.push({ id, name: family.name })
  }
  return families
}

// El aviso visible refleja el límite vigente. No retirar los avisos de entrega
// única ni exponer sus identificadores al abrir el panel.
function balance({ limit, spent, held, carriedHeld, available }: Omit<LabBalance, 'threshold'> & { carriedHeld: number }): LabBalance {
  let threshold: LabBalance['threshold'] = null
  if (limit > 0 && spent >= limit) threshold = 100
  else if (limit > 0 && BigInt(spent) * 5n >= BigInt(limit) * 4n) threshold = 80
  return { limit, spent, held: held + carriedHeld, available, threshold }
}

async function panel(store: Store, access: Access, familyId: string): Promise<LabBudget> {
  const budget = coachBudget(store, () => access.now)
  const { period, global, family } = await budget.usage(access, familyId)
  return { period, global: balance(global), family: balance(family) }
}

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
    const families = await budgetFamilies(tx)
    tx.put(budgetFamilyIndex, [...families.map(family => family.id), result.view.family.id])
  }
  return result
}

export async function labCoach(store: Store, access: Access, body: string, alive: () => boolean) {
  const command = parseCoachCommand(body)
  async function resolve(tx: Tx) {
    if (!alive()) throw new Denied('Vuelve a entrar al laboratorio.', 401)
    const account = await identify(tx, access)
    if (!account || account.status !== 'active') throw new Denied('Necesitas una cuenta activa.')
    if (!access.allowTeens && (account.snapshot.answers.age ?? 0) < 18)
      throw new Denied('Este perfil no tiene acceso al coach del laboratorio.')
    const group = await familyOf(tx, account)
    if (!group.members.some((member) =>
      member.id === account.snapshot.profile.id && member.role === account.role))
      throw new Denied('Ya no perteneces a ese grupo.')
    return { ...account, familyId: group.id }
  }
  const account = await store.run(resolve)
  const owner = account.role === 'owner' && access.identity.sub === access.ownerSub &&
    access.ownerSub === labOwner.sub
  function guard<T>(fn: (tx: Tx, current: Awaited<ReturnType<typeof resolve>>) => Promise<T>) {
    return store.run(async (tx) => {
      const current = await resolve(tx)
      if (
        current.role !== account.role ||
        current.familyId !== account.familyId ||
        current.snapshot.profile.id !== account.snapshot.profile.id ||
        current.weightUnit !== account.weightUnit ||
        current.snapshot.revision !== account.snapshot.revision
      )
        throw new Denied('Cambió tu perfil. Actualiza antes de continuar.', 409)
      const result = await fn(tx, current)
      if (!alive()) throw new Denied('Se cerró la sesión.', 401)
      return result
    })
  }
  const guarded: Store = { run: guard }
  let result: CoachResult
  if (command.type === 'setBudget' || command.type === 'budgetStatus') {
    if (!owner) throw new Denied('Solo el propietario puede administrar los límites del laboratorio.')
    result = await guarded.run(async (tx) => {
      // Resolver la familia y guardar ambos límites junto con la comprobación de revisión.
      const selected = command.familyId ?? account.familyId
      const families = await budgetFamilies(tx)
      if (!families.some(family => family.id === selected)) throw new Denied('No se encontró esa familia.', 404)
      const scoped: Store = { run: (fn) => fn(tx) }
      if (command.type === 'setBudget') {
        const budget = coachBudget(scoped, () => access.now)
        const current = await budget.usage(access, selected)
        if (command.period !== current.period || command.expectedGlobal !== current.global.limit ||
            command.expectedFamily !== current.family.limit) {
          throw new Denied('El presupuesto cambió. Actualiza antes de guardar.', 409)
        }
        await budget.setLimit(access, 'global', command.global)
        await budget.setLimit(access, { familyId: selected }, command.family)
      }
      const status = await demoCoach(scoped, account, { type: 'status' }, access.now)
      const budget = await panel(scoped, access, selected)
      const familyBalances = await Promise.all(families.map(async family => ({
        ...family,
        balance: family.id === selected ? budget.family : (await panel(scoped, access, family.id)).family,
      })))
      return { ...status, budget, budgetFamilyId: selected, budgetFamilies: familyBalances }
    })
  } else if (command.type === 'previewRoutine') {
    result = await guard(async (tx, current) => {
      const scoped: Store = { run: (fn) => fn(tx) }
      const preview = await routinePreview(tx, access, current, command)
      const status = await demoCoach(scoped, current, { type: 'status' }, access.now)
      return { ...status, ...preview, ...(owner && { budget: await panel(scoped, access, current.familyId) }) }
    })
  } else {
    result = await demoCoach(guarded, account, command, access.now, async tx => {
      const { view, food } = await execute(tx, access, { type: 'readFood' })
      if (!food) throw new Denied('No pude consultar el menú.', 409)
      return { ...buildFoodPlan({ mode: 'account', view }, food.settings, food.exclusions), stock: food.stock }
    })
    if (owner) {
      const budget = await panel(guarded, access, account.familyId)
      const available = budget.global.available > 0 && budget.family.available > 0
      result = { ...result, budget, available }
    }
  }
  if (!alive()) throw new Denied('Se cerró la sesión.', 401)
  return result
}
