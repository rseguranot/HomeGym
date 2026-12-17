import { z } from 'zod'
import { menuDates, mondayOf } from '../src/food/calendar'
import { slots } from '../src/food/catalog'

const id = z.string().min(1).max(160).regex(/^[a-zA-Z0-9_.:-]+$/)
const label = z.string().min(1).max(70).regex(/^[\p{L}\p{N}]+(?:[ '-][\p{L}\p{N}]+)*$/u)
const date = z.iso.date().refine(value => !value.startsWith('0000-'))
const revision = z.number().int().nonnegative()
const maxSlots = 31 * slots.length
const period = z.union([
  z.strictObject({ start: date, days: z.union([z.literal(7), z.literal(14)]) }),
  z.strictObject({ month: z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/) }),
])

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
})).max(maxSlots).refine(items =>
  new Set(items.map(turn => turn.date + ':' + turn.slot)).size === items.length,
)

const share = z.strictObject({
  period: period.optional(),
  householdId: id,
  monday: date.refine(value => new Date(value).getUTCDay() === 1),
  planRevision: revision,
  profileIds: z.array(id).min(2).max(5).refine(ids => new Set(ids).size === ids.length),
  portions,
  meals: z.array(z.strictObject({ id, title: label, portions }))
    .min(7 * slots.length).max(maxSlots)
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
  // Zod puede ejecutar esta comprobación después de detectar un formato inválido.
  if (!date.safeParse(data.monday).success) return false
  const base = { start: data.monday, days: 7 } as const
  const week = menuDates(base)
  if (!date.safeParse(week.at(-1)).success) return false
  const selected = data.period ?? base
  if ('month' in selected) {
    if (!week.some(day => day.slice(0, 7) === selected.month)) return false
  } else if (selected.start !== data.monday) {
    return false
  }
  const dates = menuDates(selected)
  const last = dates[dates.length - 1]
  if (!date.safeParse(last).success || data.meals.length !== dates.length * slots.length) return false
  if (![...data.shared, ...data.absences].every(turn => dates.includes(turn.date))) return false

  // Una regla semanal anterior al primer día del mes sigue vigente hasta ese domingo.
  const firstMonday = mondayOf(dates[0])
  if (data.exclusions.some(rule =>
    rule.from > last || (rule.duration === 'week' && rule.from < firstMonday),
  )) return false

  // Cada turno generado pertenece al mismo titular y solo puede cubrirse una vez.
  const remaining = new Set(dates.flatMap(day => slots.map((_, i) => day + '-m' + i)))
  let owner: string | undefined
  for (const meal of data.meals) {
    const match = /^(.+)-(\d{4}-\d{2}-\d{2}-m\d+)$/.exec(meal.id)
    if (!match) continue
    owner ??= match[1]
    if (!data.profileIds.includes(owner) || match[1] !== owner || !remaining.delete(match[2])) return false
  }
  // Solo la semana importada puede tener IDs opacos. El servidor los coteja con el plan.
  return [...remaining].every(turn => week.includes(turn.slice(0, 10)))
})

export const foodScope = { revision, householdId: id, monday: date, planRevision: revision }
const rule = z.strictObject({
  kind: z.enum(['dish', 'ingredient']), name: label, from: date, duration: z.enum(['week', 'permanent']),
})
export const foodCommands = [
  z.strictObject({ type: z.literal('readFood') }),
  z.strictObject({ type: z.literal('saveStock'), ...foodScope, pantry: stock, purchased: stock }),
  z.strictObject({ type: z.literal('changeFood'), ...foodScope, change: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('period'), period }),
    z.strictObject({ type: z.literal('portions'), portions }),
    z.strictObject({ type: z.literal('portion'), mealId: id, portions }),
    z.strictObject({ type: z.literal('replace'), mealId: id, title: label }),
    z.strictObject({ type: z.literal('exclude'), rule }),
    z.strictObject({ type: z.literal('allow'), rule }),
  ]) }),
] as const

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
