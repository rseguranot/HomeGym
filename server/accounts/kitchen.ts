import { isDeepStrictEqual } from 'node:util'
import type { AccountView } from '../../src/contracts/accounts'
import type {
  KitchenCommand,
  KitchenResult,
  KitchenShare,
  KitchenTurn,
} from '../../src/contracts/kitchen'
import { recipeAmounts, shoppingList, type MenuPeriod } from '../../src/food'
import { buildFoodPlan } from '../../src/integration/food-plan'
import { Denied, type Tx } from '../port'
import { accountKey, familyOf, type Account, type Family, validateAge } from './model'
import { projectHouseholdFood } from './household-food'

type RecordState = Pick<KitchenResult, 'revision' | 'share'>
const kitchenKey = (id: string) => 'kitchen:' + id
const turnId = (turn: KitchenTurn) => turn.date + '/' + turn.slot
const invalid = () => new Denied('Revisa los platos, las porciones y los turnos de tu semana.', 400)
const membership = () => new Denied('Comprueba la membresía y el hogar de quienes compran juntos.')
const periodOf = (share: KitchenShare): MenuPeriod =>
  share.period ?? { start: share.monday, days: 7 }

async function read(tx: Tx, id: string): Promise<RecordState> {
  return (await tx.get<RecordState>(kitchenKey(id))) ?? { revision: 0, share: null }
}

// Una salida o mudanza invalida el acuerdo incluso si la persona vuelve al mismo hogar.
// Retirar las referencias de las demás cuentas evita conservar identificadores eliminados.
export async function detachKitchen(tx: Tx, family: Family, id: string) {
  for (const member of family.members) {
    const state = await read(tx, member.id)
    if (member.id === id || state.share?.profileIds.includes(id))
      tx.put(kitchenKey(member.id), { revision: state.revision + 1, share: null })
  }
}

export function eraseKitchen(tx: Tx, id: string) {
  tx.remove(kitchenKey(id))
}

export async function ownKitchen(tx: Tx, id: string) {
  return (await read(tx, id)).share
}

function checkGroup(family: Family, id: string, share: KitchenShare) {
  const { profileIds, householdId } = share
  if (
    profileIds.length < 2 ||
    profileIds.length > 5 ||
    !profileIds.includes(id) ||
    new Set(profileIds).size !== profileIds.length ||
    !family.households.some((home) => home.id === householdId) ||
    !profileIds.every((profileId) =>
      family.members.some(
        (person) => person.id === profileId && person.householdId === householdId,
      ),
    )
  )
    throw membership()
}

// Solo reconstruir los ingredientes desde el catálogo del servidor. Nunca se aceptan
// instantáneas del cliente ni se altera el plan de entrenamiento guardado.
function cook(account: Account, family: Family, share: KitchenShare, allowTeens: boolean) {
  const snapshot = structuredClone(account.snapshot)
  const { id, email, name } = snapshot.profile
  const { age, diet, allergies } = snapshot.answers
  const active = snapshot.active
  if (
    account.familyId !== family.id ||
    account.status !== 'active' ||
    age === undefined ||
    !family.members.some(
      (person) =>
        person.id === id &&
        person.role === account.role &&
        person.householdId === share.householdId,
    )
  )
    throw membership()
  validateAge(age, account.role, allowTeens)
  if (
    !active ||
    active.profileId !== id ||
    active.revision !== share.planRevision ||
    active.monday !== share.monday ||
    !diet ||
    !allergies
  )
    throw new Denied('Revisa tu semana aceptada antes de compartirla.', 409)
  const view: AccountView = { status: 'active', role: account.role, email, name, snapshot, family }
  const portionsByMeal: Record<string, number> = {}
  const profile = {
    id,
    householdId: share.householdId,
    diet,
    allergies,
    portions: share.portions,
    professionalAvoid: share.professionalAvoid,
    intolerances: [...new Set([...share.intolerances, ...(snapshot.answers.dislikedFoods ?? [])])],
    exclusions: share.exclusions,
    portionsByMeal,
  }
  const current = buildFoodPlan(
    {
      mode: 'account',
      view,
      restrictions: {
        intolerances: share.intolerances,
        professionalAvoid: share.professionalAvoid,
      },
    },
    {
      period: periodOf(share),
      portions: share.portions,
      changes: Object.fromEntries(
        share.meals.map(({ id, title, portions }) => [id, { title, portions }]),
      ),
    },
    share.exclusions,
  )
  if (current.status !== 'ready') throw invalid()
  const meals = new Map(share.meals.map((item) => [item.id, item]))
  const turns = new Set<string>()
  if (meals.size !== share.meals.length || meals.size !== current.menu.days.length * 5)
    throw invalid()
  // Si el motor sustituyó un plato no permitido, no se autoriza en silencio.
  for (const day of current.menu.days) {
    for (const dish of day.dishes) {
      turns.add(turnId({ date: day.date, slot: dish.slot }))
      const serving = dish.servings[0]
      const item = meals.get(serving.mealId)
      if (
        !item ||
        dish.title !== item.title ||
        serving.portions !== item.portions ||
        recipeAmounts(dish, item.portions).some((line) => line.quantity <= 0)
      )
        throw invalid()
      portionsByMeal[item.id] = item.portions
    }
  }
  for (const schedule of [share.shared, share.absences]) {
    const keys = schedule.map(turnId)
    if (keys.some((key) => !turns.has(key)) || new Set(keys).size !== keys.length) throw invalid()
  }
  if (
    shoppingList(current.menu, { householdId: share.householdId }).general.some(
      (item) => !Number.isSafeInteger(Math.trunc(item.quantity)),
    )
  )
    throw invalid()
  return { view, profile, menu: current.menu }
}

function validatedCook(...args: Parameters<typeof cook>) {
  try {
    return cook(...args)
  } catch (error) {
    if (error instanceof Denied) throw error
    throw invalid()
  }
}

export async function kitchen(
  tx: Tx,
  actor: Account,
  allowTeens: boolean,
  command: KitchenCommand,
): Promise<KitchenResult> {
  if (actor.status !== 'active') throw membership()
  const family = await familyOf(tx, actor)
  const id = actor.snapshot.profile.id
  const member = family.members.find((person) => person.id === id && person.role === actor.role)
  if (!member) throw membership()
  const state = await read(tx, id)
  if (command.type === 'shareKitchen') {
    const { share, revision } = command
    if (share) {
      checkGroup(family, id, share)
      validatedCook(actor, family, share, allowTeens)
    }
    if (revision === state.revision - 1 && isDeepStrictEqual(share, state.share)) return state
    if (revision !== state.revision)
      throw new Denied('Actualiza la compra antes de cambiar con quién compartes.', 409)
    const next = { revision: revision + 1, share }
    tx.put(kitchenKey(id), next)
    return next
  }
  const { share } = state
  if (!share) return state
  checkGroup(family, id, share)
  const holder = validatedCook(actor, family, share, allowTeens)
  const participants = []
  const agreements = [{ id, share }]
  for (const person of share.profileIds) {
    if (person === id) continue
    const other = (await read(tx, person)).share
    if (
      !other ||
      other.householdId !== share.householdId ||
      other.monday !== share.monday ||
      !isDeepStrictEqual(periodOf(other), periodOf(share)) ||
      other.profileIds.length !== share.profileIds.length ||
      !share.profileIds.every((key) => other.profileIds.includes(key))
    )
      return state
    const account = await tx.get<Account>(accountKey(person))
    if (account?.snapshot.profile.id !== person) return state
    // Una cuenta suspendida, pendiente o desactualizada no autoriza una compra parcial.
    try {
      participants.push({
        ...validatedCook(account, family, other, allowTeens),
        authorized: true as const,
      })
    } catch (error) {
      if (error instanceof Denied) return state
      throw error
    }
    agreements.push({ id: person, share: other })
  }
  const groups = new Map<string, KitchenTurn & { profileIds: string[] }>()
  for (const person of agreements) {
    for (const turn of person.share.shared) {
      const group = groups.get(turnId(turn)) ?? { ...turn, profileIds: [] }
      group.profileIds.push(person.id)
      groups.set(turnId(turn), group)
    }
  }
  const shared = [...groups.values()].filter((group) => group.profileIds.length > 1)
  const absences = agreements.flatMap((person) =>
    person.share.absences.map((turn) => ({ ...turn, profileId: person.id })),
  )
  const combined = projectHouseholdFood({
    period: share.period,
    holder,
    participants,
    shared,
    absences,
    stableOrder: true,
    stock: { householdId: share.householdId, pantry: command.pantry, purchased: command.purchased },
  })
  return { ...state, combined }
}
