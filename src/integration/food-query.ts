import type { FoodDiary, MealReview } from '../food'
import { slots, validQuantity } from '../food/catalog'

export type IntakeContext = {
  // Solo una referencia externa ya revisada para el adulto, nunca una meta inferida.
  referenceKcal?: number
  // Permite aclarar turnos anteriores que no se consumieron. No equivale a guardar.
  previousSlotsConfirmed?: boolean
}

export function explainMeal(
  diary: FoodDiary,
  review: MealReview,
  age: number | undefined,
  context: IntakeContext,
) {
  const { draft, issues, projectedKcal } = review
  if (draft.profileId !== diary.profileId || review.revision !== diary.revision)
    throw new Error('Vuelve a consultar el plato con el diario actualizado.')
  if (issues.includes('restriction'))
    return {
      status: 'restricted' as const,
      text: 'Hay un ingrediente incompatible con tus restricciones. Revisemos otra opción.',
    }
  if (issues.includes('ingredients'))
    return {
      status: 'ingredients' as const,
      text: 'Confirma los ingredientes, la preparación y los acompañamientos antes de comparar.',
    }
  if (issues.includes('portion'))
    return {
      status: 'portion' as const,
      text: '¿Qué cantidad piensas comer? Confirma la porción para poder revisarla.',
    }
  if (issues.length || projectedKcal === undefined)
    return {
      status: 'estimate' as const,
      text: 'Falta una estimación para toda la porción, incluidos los acompañamientos.',
    }
  if (!age || !Number.isInteger(age) || age < 18 || !validQuantity(context.referenceKcal ?? 0))
    return {
      status: 'unrated' as const,
      text: 'Revisamos los ingredientes registrados. No hay una referencia diaria para comparar.',
    }
  const missing = slots
    .slice(0, slots.indexOf(draft.slot))
    .filter(
      (slot) =>
        !diary.entries.some(
          (entry) => entry.date === draft.date && entry.slot === slot && entry.id !== draft.id,
        ),
    )
  if (missing.length && context.previousSlotsConfirmed !== true)
    return {
      status: 'incomplete' as const,
      missing,
      text: 'Me faltan datos de hoy. Revisa si comiste algo antes y aún no lo has registrado.',
    }
  const margin = Number((context.referenceKcal! - projectedKcal).toPrecision(12))
  const comparison =
    margin >= 0
      ? 'Sí, según tu registro esta porción cabe en la referencia del día.'
      : 'Con esta porción superarías la referencia del día. Puedes comparar otra porción o cambiar un acompañamiento.'
  return {
    status: margin >= 0 ? ('within' as const) : ('above' as const),
    margin,
    text:
      comparison +
      ' El total estimado sería de ' +
      projectedKcal.toLocaleString('es-BO') +
      ' kcal.',
  }
}
