import type { Support, WeightUnit, familyBoard } from '../progress'
import type { Journal, JournalDay } from '../progress/journal'
import type { TimelineItem } from '../progress/timeline'
import type { Action, Answers, Snapshot } from './index'
import type { KitchenCommand, KitchenResult } from './kitchen'
import type { StoredWorkout, WeeklyResult, WorkoutReceipt, WorkoutReport } from './workout'
export type AccountErrorCode = 'workout-closure-conflict'
export class AccountRejection extends Error {
  constructor(readonly status: number, message: string, readonly code?: AccountErrorCode) { super(message) }
}
export type Role = 'owner' | 'admin' | 'member'
export interface Identity {
  sub: string
  email: string
  name: string
}
export interface AccountFood {
  profileId: string
  householdId: string
  monday: string
  planRevision: number
  revision: number
  settings: import('../integration/food-plan').MenuSettings
  exclusions: readonly import('../food/catalog').Exclusion[]
  stock: import('../food/shopping').Stock
}
export type FoodCommand =
  | { type: 'readFood' }
  | (Pick<AccountFood, 'revision' | 'householdId' | 'monday' | 'planRevision'> & (
      | { type: 'changeFood'; change: import('../integration/food-plan').FoodChange }
      | { type: 'saveStock'; pantry: readonly import('../food/shopping').Amount[]
          purchased: readonly import('../food/shopping').Amount[] }
    ))
export type DiaryCommand =
  | { type: 'readDiary' }
  | { type: 'saveMeal'; revision: number; mode: 'add' | 'edit'; confirmed: true
      foodScope?: Pick<AccountFood, 'revision' | 'householdId' | 'monday' | 'planRevision'>
      meal: Omit<import('../food/diary').ConfirmedMeal, 'profileId'> }
  | { type: 'removeMeal'; revision: number; mealId: string }
export type AccountCommand =
  | DiaryCommand
  | FoodCommand
  | KitchenCommand
  | { type: 'familyBoard' }
  | { type: 'support'; targetId: string; support: Support }
  | { type: 'recordWorkout'; idempotencyKey: string; report: WorkoutReport }
  | { type: 'workoutOptions'; revision: number }
  | { type: 'reschedule'; revision: number; proposal: import('../domain/recovery').Recovery; confirm: true }
  | { type: 'reserveWorkout'; starting?: true; scheduledDate?: string; workoutId: string; revision: number; device: string }
  | { type: 'weeklyFeedback' }
  | { type: 'workoutHistory' }
  | { type: 'readReminders' }
  | ({ type: 'saveReminders' } & ReminderSettings)
  | { type: 'readJournal' }
  | { type: 'progressTimeline' }
  | { type: 'setWeightUnit'; unit: WeightUnit }
  | { type: 'saveJournal'; revision: number; day: JournalDay; originalDate?: string }
  | { type: 'removeJournal'; revision: number; date: string }
  | { type: 'weekHistory' }
  | { type: 'advanceWeek'; revision: number; monday: string; answers: Answers; weekMinutes?: number; weekGentle?: true }
  | { type: 'view' }
  | { type: 'createFamily'; name: string; household: string }
  | { type: 'invite'; email: string; role: 'admin' | 'member'; householdId?: string }
  | { type: 'revoke'; invitationId: string }
  | { type: 'acceptInvite'; token: string; age: number }
  | { type: 'addHousehold'; name: string }
  | { type: 'move'; memberId: string; householdId: string }
  | { type: 'transferAdmin'; memberId: string; confirm: true }
  | { type: 'leave'; confirm: true }
  | { type: 'export' }
  | { type: 'delete'; confirm: true }
  | { type: 'requestRecovery'; previousEmail: string }
  | { type: 'approveRecovery'; requestId: string; identityChecked: true }
  | { type: 'planner'; revision: number; action: Action; timeZone?: string }
export interface AccountView {
  weightUnit?: WeightUnit
  status: 'invitedOnly' | 'active' | 'inactive' | 'needsFamily'
  role?: Role
  email: string
  name: string
  age?: number
  snapshot?: Snapshot
  family?: {
    id: string
    name: string
    households: { id: string; name: string }[]
    members: { id: string; name: string; householdId: string; role: Role; canReceiveAdmin?: boolean }[]
  }
  invitations?: { id: string; email: string; expiresAt: number; role: 'admin' | 'member' }[]
  recoveryAvailable?: true
  androidDownloadAvailable?: true
  recoveries?: { id: string; previousEmail: string; newEmail: string }[]
}
export type ReminderSettings = {
  revision: number
  preferences: Omit<import('../reminders/preferences').Preferences, 'background'>
}
export interface AccountResult {
  reminders?: ReminderSettings
  timeline?: readonly TimelineItem[]
  food?: AccountFood
  diary?: import('../food/diary').FoodDiary
  journal?: Journal
  weeks?: { monday: string; days: { date: string; title?: string; completed?: boolean }[] }[]
  board?: ReturnType<typeof familyBoard>
  kitchen?: KitchenResult
  view: AccountView
  deletedProfileId?: string
  recoveries?: import('../domain/recovery').Recovery[]
  workoutReserved?: true
  weeklyFeedback?: WeeklyResult[]
  workouts?: StoredWorkout[]
  receipt?: WorkoutReceipt
  invitationToken?: string
  exported?: unknown
}
