import type { FoodProfile, MenuPeriod, SharedMeals } from '../../src/food'

export const first: FoodProfile = {
  id: 'p1', householdId: 'casa-a', diet: 'Variada', allergies: ['Ninguna'], portions: 1,
}
export const second: FoodProfile = { ...first, id: 'p2', portions: 1.5 }
export const other: FoodProfile = { ...first, id: 'p3', householdId: 'casa-b' }
export const week: MenuPeriod = { start: '2026-12-28', days: 7 }
export const together: SharedMeals = {
  profileIds: [first.id, second.id],
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  slots: ['Desayuno'],
}
