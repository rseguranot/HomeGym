import { z } from 'zod'
import { slots } from '../src/food/catalog'

const id = z.string().min(1).max(160).regex(/^[a-zA-Z0-9_.:-]+$/)
const label = z.string().min(1).max(70).regex(/^[\p{L}\p{N}]+(?:[ '-][\p{L}\p{N}]+)*$/u)
const date = z.iso.date().refine(value => !value.startsWith('0000-'))
const revision = z.number().int().nonnegative()
const weeklySlots = 7 * slots.length

// Rechazar, sin redondear, cantidades que no se pueden expresar con esta precisión.
// Medio limón por porción puede producir un decimal adicional en la compra.
const portions = z.number().finite().positive().max(100).refine(n => Number(n.toFixed(3)) === n)
const quantity = z.number().finite().nonnegative().max(1_000_000).refine(n => Number(n.toFixed(4)) === n)

const stock = z.array(z.strictObject({
  ingredient: label,
  quantity,
  unit: z.enum(['g', 'ml', 'unidad']),
})).max(64)

const turns = z.array(z.strictObject({
  date,
  slot: z.enum(slots),
})).max(weeklySlots).refine(items =>
  new Set(items.map(turn => turn.date + ':' + turn.slot)).size === items.length,
)

const share = z.strictObject({
  householdId: id,
  monday: date.refine(value => new Date(value).getUTCDay() === 1),
  planRevision: revision,
  profileIds: z.array(id).min(2).max(5).refine(ids => new Set(ids).size === ids.length),
  portions,
  meals: z.array(z.strictObject({ id, title: label, portions }))
    .length(weeklySlots)
    .refine(meals => new Set(meals.map(meal => meal.id)).size === meals.length),
  shared: turns,
  absences: turns,
  exclusions: z.array(z.strictObject({
    kind: z.enum(['dish', 'ingredient']),
    name: label,
    from: date,
    duration: z.enum(['week', 'permanent']),
  })).max(100),
  intolerances: z.array(label).max(64),
  professionalAvoid: z.array(label).max(64),
}).refine(data => {
  const start = Date.parse(data.monday)
  const end = start + 7 * 86_400_000
  const inWeek = (day: string) => {
    const time = Date.parse(day)
    return time >= start && time < end
  }
  if (![...data.shared, ...data.absences].every(turn => inWeek(turn.date))) return false
  if (data.exclusions.some(rule =>
    Date.parse(rule.from) >= end || (rule.duration === 'week' && !inWeek(rule.from)),
  )) return false

  // E1 incluye el perfil en sus IDs. Los IDs importados pueden ser opacos.
  // El servidor comprueba siempre al titular autenticado y su plan aceptado.
  const owners = new Set<string>()
  for (const meal of data.meals) {
    const match = /^(.+)-(\d{4}-\d{2}-\d{2})-m(\d+)$/.exec(meal.id)
    if (!match) continue
    if (!data.profileIds.includes(match[1]) || !date.safeParse(match[2]).success ||
        !inWeek(match[2]) || !/^[0-4]$/.test(match[3])) return false
    owners.add(match[1])
  }
  return owners.size <= 1
})

export const kitchenCommands = [
  z.strictObject({
    type: z.literal('shareKitchen'),
    revision: revision.max(Number.MAX_SAFE_INTEGER - 1),
    share: share.nullable(),
  }),
  z.strictObject({
    type: z.literal('kitchen'),
    pantry: stock.optional(),
    purchased: stock.optional(),
  }),
] as const
