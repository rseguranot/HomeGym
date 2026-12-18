import { z } from 'zod'
import { memoryLimits } from '../src/coach/memory'
import { labBudgetStep, type CoachCommand } from '../src/contracts/coach'
import { Denied } from './port'

const text = z
  .string()
  .transform((value) => value.trim().replace(/\s+/gu, ' '))
  .refine(
    (value) =>
      value.length > 0 &&
      !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value) &&
      [...value].length <= memoryLimits.text,
  )

const revision = z.number().int().nonnegative()
const memoryId = z.number().int().positive()
const limit = z.number().int().nonnegative().multipleOf(labBudgetStep)
const familyId = z.uuidv4().refine(value => value === value.toLowerCase()).optional()
const commands = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('status') }),
  z.strictObject({ type: z.literal('budgetStatus'), familyId }),
  z.strictObject({
    type: z.literal('setBudget'),
    familyId,
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    global: limit,
    family: limit,
    expectedGlobal: limit,
    expectedFamily: limit,
  }),
  z.strictObject({ type: z.literal('ask'), id: z.string().regex(/^[a-zA-Z0-9_-]{8,96}$/), text }),
  z.strictObject({ type: z.literal('previewRoutine'), text, date: z.iso.date(), revision }),
  z.strictObject({
    type: z.literal('remember'),
    revision,
    text,
    scope: z.enum(['today', 'profile']),
  }),
  z.strictObject({ type: z.literal('edit'), revision, id: memoryId, text }),
  z.strictObject({ type: z.literal('forget'), revision, id: memoryId }),
])

const invalid = () => new Denied('Revisa la solicitud del coach.', 400)

/** Solo las operaciones administrativas aceptan una familia para el presupuesto. */
export function parseCoachCommand(body: string): CoachCommand {
  if (typeof body !== 'string') throw invalid()
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    throw invalid()
  }
  const result = commands.safeParse(value)
  if (!result.success) throw invalid()

  // JSON.parse conserva la última clave repetida. En estos comandos planos cada campo
  // debe tener un único separador fuera de las cadenas, incluso si la clave usa escapes.
  const separators = body.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length - 1
  if (separators !== Object.keys(result.data).length) throw invalid()
  return result.data
}
