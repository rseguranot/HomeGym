import { z } from 'zod'
import { slots } from '../src/food/catalog'
import { foodCommands, foodScope, kitchenCommands } from './kitchen-schema'
import type { AccountCommand } from '../src/contracts/accounts'
import { Denied } from './port'
import { choices } from '../src/contracts'
import { foodGroups } from '../src/domain/menu'
import { localTimePattern } from '../src/reminders/local'
const foods = new Set(Object.values(foodGroups()).flat())
const label = z
  .string()
  .trim()
  .min(1)
  .max(70)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
const id = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_.:-]+$/)
const email = z.string().trim().max(254).email().toLowerCase()
const age = z.number().int().min(15).max(110)
const answers = z.strictObject({
  age,
  gender: z.enum(['Masculino', 'Femenino']),
  goal: z.enum(choices.goal),
  level: z.enum(choices.level),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  minutes: z.number().int().min(10).max(60),
  location: z.enum(choices.location),
  equipment: z.array(z.enum(choices.equipment)).max(4),
  limitations: z.array(z.enum(choices.limitations)).max(3),
  diet: z.enum(choices.diet),
  allergies: z.array(z.enum(choices.allergies)).max(5),
  motivation: z.enum(choices.motivation),
  focusAreas: z.array(z.enum(choices.focusAreas)).max(choices.focusAreas.length).optional(),
  abilities: z.array(z.enum(choices.abilities)).max(choices.abilities.length).optional(),
  nextGoal: z.enum(choices.nextGoal).optional(),
  homeObjects: z.array(z.enum(choices.homeObjects)).max(choices.homeObjects.length).optional(),
  extraMotivation: z.array(z.enum(choices.motivation)).max(choices.motivation.length - 1).optional(),
  dislikedFoods: z.array(label.refine(name => foods.has(name))).max(foods.size).optional(),
  weightKg: z.number().positive().optional(),
  heightCm: z.number().positive().optional(),
})
const action = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('accept') }),
  z.strictObject({
    type: z.literal('trainingBreak'), from: z.iso.date(), through: z.iso.date(), paused: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('save'),
    step: z.number().int().min(0).max(20),
    answers: answers.partial(),
    clearMeasurement: z.enum(['weightKg', 'heightCm']).optional(),
  }),
  z.strictObject({ type: z.literal('generate'), answers }),
  z.strictObject({ type: z.literal('reschedule'), workoutId: id, time: answers.shape.time }),
  z.strictObject({ type: z.literal('replace'), mealId: id, title: label }),
])
const journalDate = z.iso.date()
const measurement = z.number().positive().optional()
const journalDay = z.strictObject({
  date: journalDate,
  weight: z.strictObject({ unit: z.enum(['kg', 'lb']), value: z.number().positive() }).optional(),
  measures: z.strictObject({
    waist: measurement, abdomen: measurement, chest: measurement, arms: measurement, legs: measurement,
  }).optional(),
})
const commands = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('readDiary') }),
  z.strictObject({
    type: z.literal('removeMeal'), foodScope: z.strictObject(foodScope).optional(), revision: z.int().nonnegative(), mealId: id,
  }),
  z.strictObject({
    type: z.literal('saveMeal'), foodScope: z.strictObject(foodScope).optional(), revision: z.int().nonnegative(), mode: z.enum(['add', 'edit']),
    confirmed: z.literal(true),
    meal: z.strictObject({
      id, date: z.iso.date(), slot: label, title: z.string().trim().min(1).max(160),
      source: z.enum(['menu', 'photo', 'voice', 'text', 'coach']),
      ingredientsVerified: z.literal(true), portionUncertain: z.literal(false).optional(),
      portions: z.number().positive(), estimatedKcal: z.number().nonnegative(),
      ingredients: z.array(z.strictObject({
        ingredient: z.string().trim().min(1).max(120), unit: z.enum(['g','ml','unidad']), quantity: z.number().positive(),
      })).min(1).max(64),
    }),
  }),
  z.strictObject({ type: z.literal('readReminders') }),
  z.strictObject({
    type: z.literal('saveReminders'),
    revision: z.number().int().nonnegative(),
    preferences: z.strictObject({
      workout: z.boolean(), weekly: z.boolean().optional(),
      weight: z.boolean().optional(), measures: z.boolean().optional(), photos: z.boolean().optional(),
      quietHours: z.strictObject({ start: z.string().regex(localTimePattern), end: z.string().regex(localTimePattern) })
        .refine(hours => hours.start !== hours.end).optional(),
      mealTimes: z.record(z.string().refine(slot => slots.includes(slot)), z.string().regex(localTimePattern)),
    }),
  }),
  z.strictObject({ type: z.literal('readJournal') }),
  z.strictObject({ type: z.literal('progressTimeline') }),
  z.strictObject({ type: z.literal('setWeightUnit'), unit: z.enum(['kg', 'lb']) }),
  z.strictObject({ type: z.literal('saveJournal'), revision: z.int().nonnegative(),
    day: journalDay, originalDate: journalDate.optional() }),
  z.strictObject({ type: z.literal('removeJournal'), revision: z.int().nonnegative(), date: journalDate }),
  ...foodCommands,
  ...kitchenCommands,
  z.strictObject({ type: z.literal('familyBoard') }),
  z.strictObject({
    type: z.literal('support'),
    targetId: z.string().min(1).max(768),
    support: z.enum(['👏', '💪', '❤️', '¡Buen trabajo!', '¡Vamos, tú puedes!']),
  }),
  z.strictObject({
    type: z.literal('workoutOptions'), revision: z.int().nonnegative(),
  }),
  z.strictObject({
    type: z.literal('reschedule'), revision: z.int().nonnegative(), confirm: z.literal(true),
    proposal: z.strictObject({
      type: z.literal('recoverWorkout'), workoutId: z.string().min(1).max(512),
      from: z.iso.date(), to: z.iso.date(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    }),
  }),
  z.strictObject({
    type: z.literal('reserveWorkout'), scheduledDate: z.iso.date().optional(), workoutId: z.string().min(1).max(512),
    revision: z.number().int().nonnegative(), device: z.uuidv4(), starting: z.literal(true).optional(),
  }).refine(cmd => !cmd.starting || !!cmd.scheduledDate),
  z.strictObject({ type: z.literal('weeklyFeedback') }),
  z.strictObject({ type: z.literal('workoutHistory') }),
  z.strictObject({ type: z.literal('weekHistory') }),
  z.strictObject({
    type: z.literal('advanceWeek'), revision: z.number().int().nonnegative(),
    monday: z.iso.date(), answers, weekMinutes: z.number().int().min(10).max(60).optional(),
    weekGentle: z.literal(true).optional(),
  }).refine(cmd => !cmd.weekGentle || cmd.weekMinutes === undefined),
  z.strictObject({
    type: z.literal('recordWorkout'),
    idempotencyKey: id,
    report: z.strictObject({
      profileId: id,
      workoutId: id,
      revision: z.number().int().positive(),
      startedAtMs: z.number().int().nonnegative(),
      endedAtMs: z.number().int().nonnegative(),
      activeMs: z.number().int().nonnegative(),
      blockIndex: z.number().int().min(0).max(122),
      minutes: z.number().int().min(1).max(60),
      location: answers.shape.location,
      equipment: answers.shape.equipment.min(1),
      focus: z.enum(['piernas', 'abdomen', 'superior']).optional(),
      sets: z
        .array(
          z.strictObject({
            coached: z.number().int().min(0).max(10),
            corrected: z.number().int().min(0).max(999).nullable(),
          }),
        )
        .max(60),
      feedback: z.strictObject({
        feeling: z.string().trim().min(1).max(320),
        difficulty: z.enum(['Fácil', 'Adecuada', 'Muy difícil']),
        shortOnTime: z.boolean().optional(),
      }),
    }),
  }),
  z.strictObject({ type: z.literal('view') }),
  z.strictObject({ type: z.literal('createFamily'), name: label, household: label }),
  z.strictObject({
    type: z.literal('invite'),
    email,
    role: z.enum(['admin', 'member']),
    householdId: id.optional(),
  }),
  z.strictObject({ type: z.literal('revoke'), invitationId: id }),
  z.strictObject({
    type: z.literal('acceptInvite'),
    token: z.string().regex(/^[a-zA-Z0-9_-]{32,128}$/),
    age,
  }),
  z.strictObject({ type: z.literal('addHousehold'), name: label }),
  z.strictObject({ type: z.literal('move'), memberId: id, householdId: id }),
  z.strictObject({ type: z.literal('transferAdmin'), memberId: id, confirm: z.literal(true) }),
  z.strictObject({ type: z.literal('leave'), confirm: z.literal(true) }),
  z.strictObject({ type: z.literal('export') }),
  z.strictObject({ type: z.literal('delete'), confirm: z.literal(true) }),
  z.strictObject({ type: z.literal('requestRecovery'), previousEmail: email }),
  z.strictObject({
    type: z.literal('approveRecovery'),
    requestId: id,
    identityChecked: z.literal(true),
  }),
  z.strictObject({
    type: z.literal('planner'),
    revision: z.number().int().nonnegative(),
    action,
    timeZone: z.string().min(1).max(96).optional(),
  }),
])
const regularBytes = 16 * 1024
export const kitchenBytes = 64 * 1024
// Solo el menú extendido necesita enviar más de 35 platos en una misma confirmación.
// El esquema estricto completo se sigue aplicando a todos los comandos.
const extendedKitchen = z.object({
  type: z.literal('shareKitchen'),
  share: z.object({
    period: z.union([z.object({ month: z.string() }), z.object({ days: z.literal(14) })]),
  }),
})
export function parseCommand(body: string): AccountCommand {
  const bytes = Buffer.byteLength(body)
  if (bytes > kitchenBytes) throw new Denied('Solicitud demasiado grande.', 413)
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    if (bytes > regularBytes) throw new Denied('Solicitud demasiado grande.', 413)
    throw new Denied('Solicitud incompleta.', 400)
  }
  if (bytes > regularBytes && !extendedKitchen.safeParse(value).success) {
    throw new Denied('Solicitud demasiado grande.', 413)
  }
  const result = commands.safeParse(value)
  if (!result.success && typeof value === 'object' && value !== null && 'type' in value) {
    if (value.type === 'saveReminders' || value.type === 'readReminders')
      throw new Denied('Revisa los avisos y las horas de comida.', 400)
    if (value.type === 'setWeightUnit') throw new Denied('Elige libras o kilogramos.', 400)
    if (value.type === 'readJournal' || value.type === 'saveJournal' || value.type === 'removeJournal')
      throw new Denied('Revisa los datos de la bitácora.', 400)
    if (value.type === 'saveStock' || value.type === 'changeFood' || value.type === 'readFood')
      throw new Denied('Revisa las opciones del menú, las cantidades y las unidades.', 400)
    if (value.type === 'saveMeal' || value.type === 'removeMeal' || value.type === 'readDiary')
      throw new Denied('Revisa los datos de la comida y confirma la porción.', 400)
    if (value.type === 'workoutOptions' || value.type === 'reschedule')
      throw new Denied('Revisa la fecha y confirma el cambio de entrenamiento.', 400)
    if (value.type === 'reserveWorkout' || value.type === 'recordWorkout') throw new Denied('Revisa los datos del entrenamiento.', 400)
    if (value.type === 'transferAdmin')
      throw new Denied('Elige un integrante y confirma la transferencia.', 400)
  }
  if (!result.success)
    throw new Denied('Revisa los datos de la solicitud. La edad mínima es de 15 años.', 400)
  return result.data
}
