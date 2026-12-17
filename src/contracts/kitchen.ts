import type { Amount, Exclusion, KitchenDish, profileMenu, shoppingList } from '../food'

export interface KitchenTurn {
  date: string
  slot: string
}

/** Cada cuenta autoriza solo su semana y un grupo exacto. La lista incluye al titular. */
export interface KitchenShare {
  householdId: string
  monday: string
  planRevision: number
  profileIds: string[]
  portions: number
  meals: { id: string; title: string; portions: number }[]
  shared: KitchenTurn[]
  absences: KitchenTurn[]
  exclusions: Exclusion[]
  intolerances: string[]
  professionalAvoid: string[]
}

export type KitchenCommand =
  | { type: 'shareKitchen'; revision: number; share: KitchenShare | null }
  | { type: 'kitchen'; pantry?: Amount[]; purchased?: Amount[] }

export interface KitchenResult {
  revision: number
  share: KitchenShare | null
  combined?: {
    monday: string
    personal: ReturnType<typeof profileMenu>
    cooking: (KitchenTurn & {
      title: string
      cooking: KitchenDish['cooking']
      portions: number
      ingredients: Amount[]
    })[]
    shopping: ReturnType<typeof shoppingList>
  }
}
