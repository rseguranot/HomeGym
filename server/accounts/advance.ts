import { shorterDuration, type Snapshot } from '../../src/contracts'
import type { AccountCommand } from '../../src/contracts/accounts'
import { advanceWeek } from '../../src/domain/next-week'
import { PlannerError } from '../../src/domain/questionnaire'
import { Denied, type Tx } from '../port'
import { archiveWeek } from './archive'
import { accountKey, validateAge, type Account } from './model'

export async function advanceAccount(
  tx: Tx, actor: Account, cmd: Extract<AccountCommand, { type: 'advanceWeek' }>, allowTeens: boolean,
): Promise<void> {
  if (actor.status !== 'active') throw new Denied('Necesitas una membresía activa para avanzar de semana.')
  const { answers, weekMinutes, revision, monday } = cmd
  const age = actor.snapshot.answers.age
  if (age === undefined) throw new Denied('Completa la edad antes de continuar.', 400)
  if (answers.age !== age) throw new Denied('La edad registrada no se puede cambiar desde el cuestionario.')
  validateAge(age, actor.role, allowTeens)
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Denied('Revisa la versión del plan.', 400)
  if (cmd.weekGentle !== undefined && (cmd.weekGentle !== true || weekMinutes !== undefined)) {
    throw new Denied('Elige solo un ajuste para esta semana.', 400)
  }
  if (weekMinutes !== undefined && weekMinutes !== shorterDuration(answers.minutes)) {
    throw new Denied('Solo puedes reducir la duración habitual un nivel esta semana. El mínimo es de 10 minutos.', 400)
  }

  const input = {
    ...actor.snapshot,
    answers: weekMinutes === undefined ? answers : { ...answers, minutes: weekMinutes },
  }
  let next: Snapshot
  try {
    next = advanceWeek(input, revision, monday, cmd.weekGentle)
  } catch (error) {
    if (!(error instanceof PlannerError)) throw error
    throw new Denied(error.message, revision !== actor.snapshot.revision ? 409 : 400)
  }
  // El dominio devuelve la misma referencia si este lunes ya se activó.
  if (next === input) return

  await archiveWeek(tx, actor.snapshot)
  const snapshot = { ...next, answers }
  delete actor.startedWorkouts
  delete actor.reservations
  tx.put(accountKey(snapshot.profile.id), { ...actor, snapshot })
  actor.snapshot = snapshot
}
