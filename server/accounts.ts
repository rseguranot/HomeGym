import { board, detachBoard, publishSchedule, publishWorkout } from './accounts/board'
import { advanceAccount } from './accounts/advance'
import { exportWeeks, eraseWeeks } from './accounts/archive'
import { accountFood, eraseFood, exportFood, invalidateFoodEdits } from './accounts/food'
import { accountDiary, eraseDiary, loadDiary } from './accounts/diary'
import { accountJournal, eraseJournal, loadJournal } from './accounts/journal'
import { accountTimeline } from '../src/progress/timeline'
import { stagePhotoErasure } from './photos/records'
import { randomUUID } from 'node:crypto'
import { weeklyResults, eraseWorkouts, readWorkouts, recordWorkout } from './accounts/workouts'
import { detachKitchen, eraseKitchen, kitchen, ownKitchen } from './accounts/kitchen'
import { eraseProfileMemory, exportProfileMemory } from '../src/coach/memory'
import type { AccountCommand, AccountResult, AccountView } from '../src/contracts/accounts'
import { recover, recovery } from '../src/domain/recovery'
import { breakConflict, workoutsToPause } from '../src/domain/breaks'
import { transition } from '../src/domain/actions'
import { PlannerError } from '../src/domain/questionnaire'
import { Denied, type Access, type Tx } from './port'
import {
  accountKey, familyKey, familyOf, hash, identify, joinFamily, normalize, observeAdult, requireManager,
  unlinkAccount, validateAge, type Account, type Family,
} from './accounts/model'
import {
  acceptInvite, discardIncoming, discardOutgoing, invite, listInvitations, revoke,
} from './accounts/invitations'
import { approveRecovery, clearRecoveries, listRecoveries, requestRecovery } from './accounts/recovery'

const maxHouseholds = 5

// El dispositivo aporta su zona. La hora de referencia siempre procede del servidor.
function plannerDay(at: number, timeZone = 'UTC') {
  try {
    const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(at)
    const read = (type: string) => Number(parts.find(part => part.type === type)?.value)
    return new Date(read('year'), read('month') - 1, read('day'), 12)
  } catch {
    throw new Denied('Revisa la zona horaria del dispositivo.', 400)
  }
}

function familyAdmin(family: Family, actor: Account) {
  if (actor.role !== 'admin' || actor.status !== 'active' || actor.familyId !== family.id) return
  const managers = family.members.filter(member => member.role !== 'member')
  const admin = managers[0]
  if (managers.length === 1 && admin?.role === 'admin' && admin.id === actor.snapshot.profile.id) return admin
}

async function eligibleMember(tx: Tx, family: Family, member: Family['members'][number]) {
  if (member.role !== 'member') return
  const account = await tx.get<Account>(accountKey(member.id))
  if (account?.status !== 'active' || account.role !== 'member' || account.familyId !== family.id ||
      account.snapshot.profile.id !== member.id) return
  const age = account.snapshot.answers.age
  if (age !== undefined && Number.isInteger(age) && age >= 18 && age <= 110) return account
}

async function view(tx: Tx, access: Access, actor?: Account): Promise<AccountView> {
  const recoveryAvailable = access.allowCrossAccountRecovery === true
  if (!actor) {
    const { name, email } = access.identity
    return { status: 'invitedOnly', name, email: normalize(email),
      ...(recoveryAvailable ? { recoveryAvailable: true } : {}) }
  }
  const { status, role, snapshot } = actor
  const { name, email } = snapshot.profile
  const result: AccountView = { status, role, email, name }
  if (actor.weightUnit && status === 'active') result.weightUnit = actor.weightUnit
  if (snapshot.answers.age !== undefined) result.age = snapshot.answers.age
  if (status === 'inactive') return result
  if (status === 'active') {
    const family = await familyOf(tx, actor)
    if (!family.members.some(member => member.id === snapshot.profile.id && member.role === role)) {
      throw new Denied('La membresía ya no está disponible.')
    }
    // La elegibilidad solo existe en la respuesta del administrador, nunca en la fila compartida.
    const admin = familyAdmin(family, actor)
    const members = await Promise.all(family.members.map(async member => {
      const { id, name, householdId, role } = member
      const eligible = admin && await eligibleMember(tx, family, member)
      return { id, name, householdId, role, ...(eligible ? { canReceiveAdmin: true } : {}) }
    }))
    result.family = { ...family, members }
    result.snapshot = snapshot
  }
  if (role !== 'member') result.invitations = await listInvitations(tx, actor, access.now)
  if (role === 'owner' && recoveryAvailable) {
    result.recoveryAvailable = true
    result.recoveries = await listRecoveries(tx, access.now)
  }
  return result
}

async function transferAdmin(tx: Tx, actor: Account, cmd: Extract<AccountCommand, { type: 'transferAdmin' }>) {
  if (cmd.confirm !== true) throw new Denied('Confirma la transferencia de administración.', 400)
  if (actor.role !== 'admin' || actor.status !== 'active') {
    throw new Denied('Solo el administrador familiar activo puede transferir la administración.')
  }
  const family = await familyOf(tx, actor)
  const current = familyAdmin(family, actor)
  if (!current) throw new Denied('La administración del grupo ya no está disponible.')
  const member = family.members.find(item => item.id === cmd.memberId)
  const next = member && await eligibleMember(tx, family, member)
  if (!member || !next) throw new Denied('Elige a otro integrante activo de tu grupo que tenga al menos 18 años.')

  // Solo el administrador saliente pudo emitir las invitaciones vigentes de esta familia.
  await discardOutgoing(tx, actor)
  actor.role = 'member'
  current.role = 'member'
  next.role = 'admin'
  member.role = 'admin'
  tx.put(accountKey(current.id), actor)
  tx.put(accountKey(member.id), next)
  tx.put(familyKey(family.id), family)
}

async function changeFamily(tx: Tx, actor: Account, cmd: Extract<AccountCommand, { type: 'addHousehold' | 'move' }>) {
  requireManager(actor)
  const family = await familyOf(tx, actor)
  if (cmd.type === 'addHousehold') {
    if (family.households.length >= maxHouseholds) {
      throw new Denied('El grupo ya tiene cinco hogares.', 409)
    }
    family.households.push({ id: randomUUID(), name: cmd.name })
  } else {
    const member = family.members.find(item => item.id === cmd.memberId)
    if (!member || !family.households.some(item => item.id === cmd.householdId)) {
      throw new Denied('El integrante y el hogar deben pertenecer a tu grupo.')
    }
    if (member.householdId !== cmd.householdId) {
      await detachKitchen(tx, family, member.id)
      await invalidateFoodEdits(tx, member.id)
    }
    member.householdId = cmd.householdId
  }
  tx.put(familyKey(family.id), family)
}

async function depart(tx: Tx, actor: Account, cmd: Extract<AccountCommand, { type: 'leave' | 'delete' }>, now: number) {
  if (actor.role === 'owner') {
    throw new Denied('Antes de salir o eliminar la cuenta propietaria se debe definir la sucesión.')
  }
  if (cmd.confirm !== true) throw new Denied('No se puede confirmar esta operación.')
  const { id, email } = actor.snapshot.profile
  if (cmd.type === 'leave' && actor.status !== 'active') throw new Denied('No tienes una membresía activa.')
  if (actor.familyId && (actor.status === 'active' || actor.role === 'admin')) {
    const family = await familyOf(tx, actor)
    await detachKitchen(tx, family, id)
    await detachBoard(tx, family, id)
    family.members = family.members.filter(member => member.id !== id)
    if (actor.role === 'admin' && family.members.length) {
      throw new Denied('No puedes dejar al grupo sin administrador. Transfiere la administración a otro adulto antes de salir.', 409)
    }
    if (cmd.type === 'delete' && actor.role === 'admin') tx.remove(familyKey(family.id))
    else tx.put(familyKey(family.id), family)
  }
  await discardIncoming(tx, email)
  if (actor.role === 'admin') await discardOutgoing(tx, actor)
  if (cmd.type === 'delete') {
    await clearRecoveries(tx, actor, now)
    eraseProfileMemory(tx, id)
    eraseWorkouts(tx, id)
    eraseFood(tx, id)
    eraseDiary(tx, id)
    eraseJournal(tx, id)
    await eraseWeeks(tx, id)
    eraseKitchen(tx, id)
    unlinkAccount(tx, actor)
    tx.remove(accountKey(id))
    return undefined
  }
  delete actor.reservations
  actor.status = 'inactive'
  tx.put(accountKey(id), actor)
  return actor
}

async function updatePlanner(tx: Tx, access: Access, actor: Account, cmd: Extract<AccountCommand, { type: 'planner' }>) {
  if (actor.status !== 'active') throw new Denied('Necesitas una membresía activa para usar el plan.')
  const { action, revision } = cmd
  const age = actor.snapshot.answers.age
  if (action.type === 'save' || action.type === 'generate') {
    if (age !== undefined && Object.hasOwn(action.answers, 'age') && action.answers.age !== age) {
      throw new Denied('La edad registrada no se puede cambiar desde el cuestionario.')
    }
    const declared = age ?? action.answers.age
    if (declared === undefined) throw new Denied('Completa la edad antes de continuar.', 400)
    validateAge(declared, actor.role, access.allowTeens)
  }
  try {
    const day = action.type === 'generate' ? plannerDay(access.now, cmd.timeZone) : undefined
    const next = transition(actor.snapshot, revision, action, day)
    if (next !== actor.snapshot && action.type === 'trainingBreak') {
      const affected = workoutsToPause(actor.snapshot, action)
      if (affected.length) {
        const closed = await readWorkouts(tx, actor.snapshot.profile.id)
        for (const { date, id } of affected) {
          if (closed.some(row => row.workoutId === id)) throw new Denied(breakConflict(date), 409)
          if (actor.startedWorkouts?.includes(id))
            throw new Denied('Ya se autorizó el inicio de la rutina del ' + date + '. Conservamos la fecha para sincronizarla.', 409)
          if (actor.reservations?.some(row => row.workoutId === id && row.expiresAt > access.now))
            throw new Denied('Hay un entrenamiento reservado para el ' + date + '. Elige otras fechas o intenta más tarde.', 409)
        }
      }
    }
    const changed = next !== actor.snapshot
    actor.snapshot = next
    const observed = (action.type === 'save' || action.type === 'generate') && observeAdult(actor, access.now)
    if (changed || observed) {
      tx.put(accountKey(next.profile.id), actor)
    }
  } catch (error) {
    if (!(error instanceof PlannerError)) throw error
    throw new Denied(error.message, revision !== actor.snapshot.revision ? 409 : 400)
  }
}

export async function execute(tx: Tx, access: Access, cmd: AccountCommand): Promise<AccountResult> {
  if ((cmd.type === 'requestRecovery' || cmd.type === 'approveRecovery') &&
      access.allowCrossAccountRecovery !== true) {
    throw new Denied('La recuperación entre cuentas no está habilitada.')
  }
  let actor = await identify(tx, access)
  if (cmd.type === 'acceptInvite') {
    actor = await acceptInvite(tx, access, actor, cmd)
    await clearRecoveries(tx, actor, access.now)
    return { view: await view(tx, access, actor) }
  }
  if (cmd.type === 'requestRecovery') {
    if (actor) throw new Denied('Solicita la recuperación desde la nueva cuenta de Google.')
    await requestRecovery(tx, access, cmd.previousEmail)
    return { view: await view(tx, access) }
  }
  if (!actor) {
    if (cmd.type === 'view') return { view: await view(tx, access) }
    throw new Denied('Necesitas una invitación válida para acceder a HomeGym.')
  }
  if (cmd.type === 'leave' || cmd.type === 'delete') {
    const remaining = await depart(tx, actor, cmd, access.now)
    if (cmd.type === 'delete') await stagePhotoErasure(tx, actor.snapshot.profile.id)
    return { view: await view(tx, access, remaining),
      ...(cmd.type === 'delete' ? { deletedProfileId: actor.snapshot.profile.id } : {}) }
  }
  if (cmd.type === 'export') {
    const { role, status, snapshot } = actor
    const { email, name } = snapshot.profile
    const age = snapshot.answers.age
    // Una descarga sigue disponible aunque se suspenda el acceso adolescente.
    // La respuesta no debe restablecer la vista de familia en ese caso.
    const own = age !== undefined && age < 18 && !access.allowTeens
      ? { role, status, email, name, age }
      : await view(tx, access, actor)
    const memories = await exportProfileMemory(tx, snapshot.profile.id, access.now)
    const workouts = await readWorkouts(tx, snapshot.profile.id)
    const food = await exportFood(tx, snapshot.profile.id)
    const diary = await loadDiary(tx, snapshot.profile.id)
    const journal = await loadJournal(tx, snapshot.profile.id)
    const weeks = await exportWeeks(tx, snapshot.profile.id)
    const kitchenShare = await ownKitchen(tx, snapshot.profile.id)
    return { view: own, exported: { role, status, snapshot, ...(weeks.length ? { weeks } : {}),
      ...(food ? { food } : {}),
      ...(diary.entries.length ? { diary } : {}),
      ...(journal.records.length ? { journal } : {}),
      ...(actor.reminders ? { reminders: actor.reminders } : {}),
      ...(actor.weightUnit ? { weightUnit: actor.weightUnit } : {}),
      ...(memories.length ? { memories } : {}), ...(workouts.length ? { workouts } : {}), ...(kitchenShare ? { kitchenShare } : {}) } }
  }
  if (actor.status === 'inactive' && cmd.type !== 'view') {
    throw new Denied('Necesitas una nueva invitación para volver al grupo.')
  }
  const age = actor.snapshot.answers.age
  if (actor.status === 'active' && age !== undefined) validateAge(age, actor.role, access.allowTeens)
  let invitationToken: string | undefined
  const priorPlan = actor.snapshot.active
  switch (cmd.type) {
    case 'readReminders':
    case 'saveReminders': {
      const own = await view(tx, access, actor)
      if (!own.family || actor.status !== 'active') throw new Denied('Se requiere una membresía activa.')
      let reminders = actor.reminders ?? { revision: 0, preferences: { workout: true, mealTimes: {} } }
      if (cmd.type === 'saveReminders') {
        const { preferences, revision } = cmd
        if ((!age || age < 18) && (preferences.weight || preferences.measures || preferences.photos))
          throw new Denied('Estos avisos requieren un perfil adulto.')
        if (revision !== reminders.revision)
          throw new Denied('Los avisos cambiaron en otro equipo. Vuelve a abrirlos.', 409)
        reminders = { revision: revision + 1, preferences }
        actor.reminders = reminders
        tx.put(accountKey(actor.snapshot.profile.id), actor)
      }
      return { view: own, reminders }
    }
    case 'setWeightUnit':
      if (actor.status !== 'active') throw new Denied('Se requiere una membresía activa.')
      if (actor.weightUnit !== cmd.unit) {
        actor.weightUnit = cmd.unit
        tx.put(accountKey(actor.snapshot.profile.id), actor)
      }
      break
    case 'workoutOptions':
    case 'reschedule': {
      const own = await view(tx, access, actor)
      const { snapshot } = actor
      const { active, profile } = snapshot
      if (!own.family || actor.status !== 'active' || !active || active.profileId !== profile.id)
        throw new Denied('Necesitas una semana activa para recuperar una sesión.')
      const parts = new Intl.DateTimeFormat('en', {
        timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).formatToParts(access.now)
      const part = (name: string) => parts.find(p => p.type === name)!.value
      const clock = { today: [part('year'), part('month'), part('day')].join('-'), time: part('hour') + ':' + part('minute') }
      const unavailable = new Set((await readWorkouts(tx, profile.id)).map(row => row.workoutId))
      for (const id of actor.startedWorkouts ?? []) unavailable.add(id)
      for (const item of actor.reservations ?? []) {
        if (item.expiresAt > access.now) unavailable.add(item.workoutId)
      }
      if (cmd.type === 'workoutOptions') {
        if (snapshot.revision !== cmd.revision) throw new Denied('El calendario cambió. Recarga tu semana.', 409)
        const recoveries = active.days.flatMap(day => {
          const option = recovery(snapshot, day.date, clock)
          return option && !unavailable.has(option.workoutId) ? [option] : []
        })
        return { view: own, recoveries }
      }
      if (!cmd.confirm) throw new Denied('Confirma el cambio de fecha.', 400)
      let next
      try {
        next = recover(snapshot, cmd.revision, cmd.proposal, clock)
      } catch (error) {
        if (error instanceof PlannerError) throw new Denied(error.message, 409)
        throw error
      }
      if (next === snapshot) return { view: own }
      if (unavailable.has(cmd.proposal.workoutId))
        throw new Denied('Esta rutina ya tiene actividad o está reservada en otro equipo. Conservamos su fecha.', 409)
      actor.snapshot = next
      tx.put(accountKey(profile.id), actor)
      break
    }
    case 'readFood':
    case 'changeFood':
    case 'saveStock': {
      const own = await view(tx, access, actor)
      const food = await accountFood(tx, own, cmd)
      if (cmd.type === 'changeFood' && own.family && await ownKitchen(tx, food.profileId))
        await detachKitchen(tx, own.family, food.profileId)
      return { view: own, food }
    }
    case 'readDiary':
    case 'saveMeal':
    case 'removeMeal': {
      const own = await view(tx, access, actor)
      if (cmd.type !== 'readDiary' && cmd.foodScope) {
        const food = await accountFood(tx, own, { type: 'readFood' })
        const scope = cmd.foodScope
        if (food.revision !== scope.revision || food.householdId !== scope.householdId ||
            food.monday !== scope.monday || food.planRevision !== scope.planRevision)
          throw new Denied('El menú cambió. Actualiza la página antes de confirmar la comida.', 409)
      }
      return { view: own, diary: await accountDiary(tx, own, cmd) }
    }
    case 'readJournal':
    case 'saveJournal':
    case 'removeJournal': {
      const own = await view(tx, access, actor)
      const journal = await accountJournal(tx, own, access.now, cmd)
      if (cmd.type === 'saveJournal' && observeAdult(actor, access.now)) tx.put(accountKey(actor.snapshot.profile.id), actor)
      return { view: own, journal }
    }
    case 'advanceWeek': {
      if (actor.status !== 'active') throw new Denied('Se requiere una membresía activa.')
      const own = await view(tx, access, actor)
      if (!own.family) throw new Denied('Revisa tu grupo familiar.')
      const previous = actor.snapshot.active?.monday
      await advanceAccount(tx, actor, cmd, access.allowTeens)
      if (previous !== actor.snapshot.active?.monday) {
        await detachKitchen(tx, own.family, actor.snapshot.profile.id)
      }
      break
    }
    case 'familyBoard':
    case 'support': {
      if (actor.status !== 'active') throw new Denied('Se requiere una membresía activa.')
      const own = await view(tx, access, actor)
      return { view: own, board: await board(tx, own, access.now, cmd) }
    }
    case 'kitchen':
    case 'shareKitchen':
      return { view: await view(tx, access, actor), kitchen: await kitchen(tx, actor, access.allowTeens, cmd) }
    case 'progressTimeline': {
      if (actor.status !== 'active') throw new Denied('Se requiere una membresía activa.')
      const own = await view(tx, access, actor)
      const id = actor.snapshot.profile.id
      const weeks = await exportWeeks(tx, id)
      const history = weeks.flatMap(week => week.active ? [week.active] : [])
      const journal = await loadJournal(tx, id)
      const workouts = await readWorkouts(tx, id)
      const timeline = accountTimeline({ ...actor.snapshot, history }, { ...journal, profileId: id },
        workouts, actor.weightUnit ?? 'lb')
      return { view: own, timeline }
    }
    case 'weekHistory': {
      if (actor.status !== 'active') throw new Denied('Se requiere una membresía activa.')
      const own = await view(tx, access, actor)
      const id = actor.snapshot.profile.id
      const reports = new Map((await readWorkouts(tx, id)).map(row => [row.workoutId, row.complete]))
      const weeks = (await exportWeeks(tx, id)).reverse().map(({ active }) => ({
        monday: active!.monday,
        days: active!.days.map(({ date, workout, pausedWorkout }) => {
          const session = workout ?? pausedWorkout
          if (!session || (!workout && !reports.has(session.id))) return { date }
          return { date, title: session.title, completed: reports.get(session.id) }
        }),
      }))
      return { view: own, weeks }
    }
    case 'reserveWorkout':
    case 'weeklyFeedback':
    case 'workoutHistory':
    case 'recordWorkout': {
      if (actor.status !== 'active') throw new Denied('Se requiere una membresía activa.')
      const own = await view(tx, access, actor)
      if (cmd.type === 'workoutHistory') return {view:own,workouts:await readWorkouts(tx,actor.snapshot.profile.id)}
      const existing = await readWorkouts(tx, actor.snapshot.profile.id)
      if (cmd.type === 'weeklyFeedback' || cmd.type === 'reserveWorkout') {
        const { active, profile } = actor.snapshot
        const weeklyFeedback = weeklyResults(active, profile.id, existing)
        if (cmd.type === 'weeklyFeedback') return { view: own, weeklyFeedback }
        if (cmd.starting && !cmd.scheduledDate) throw new Denied('Confirma la fecha de la rutina.', 400)
        if (!active || active.profileId !== profile.id || active.revision !== cmd.revision ||
            !active.days.some(day => day.workout?.id === cmd.workoutId &&
              (cmd.scheduledDate ? day.date === cmd.scheduledDate : cmd.workoutId.endsWith(day.date + '-w'))))
          throw new Denied('El calendario cambió. Recarga para ver la sesión actual.', 409)
        if (existing.some(row => row.workoutId === cmd.workoutId)) return { view: own, weeklyFeedback }

        // La lectura del perfil, la de los cierres y la reserva comparten una
        // transacción. Una carrera obliga a volver a comprobar ambas lecturas.
        const holder = hash(profile.id + ':' + cmd.device.toLowerCase())
        const live = (actor.reservations ?? []).filter(item => item.expiresAt > access.now &&
          active.days.some(day => (day.workout ?? day.pausedWorkout)?.id === item.workoutId))
        if (live.some(item => item.workoutId === cmd.workoutId && item.holder !== holder))
          throw new Denied('Ya hay una sesión de esta rutina en otro dispositivo. Continúa allí o vuelve a intentarlo más tarde.', 409)
        // El reloj solo arranca tras autorizar la fecha. La exclusividad del equipo
        // vence a las dos horas, pero la fecha queda protegida hasta el cierre o archivo.
        if (cmd.starting && !actor.startedWorkouts?.includes(cmd.workoutId))
          actor.startedWorkouts = [...(actor.startedWorkouts ?? []), cmd.workoutId]
        actor.reservations = [...live.filter(item => item.workoutId !== cmd.workoutId),
          { workoutId: cmd.workoutId, holder, expiresAt: access.now + 120 * 60_000 }]
        tx.put(accountKey(profile.id), actor)
        return { view: own, weeklyFeedback, workoutReserved: true }
      }
      const receipt = await recordWorkout(tx, own, cmd.idempotencyKey, cmd.report)
      if (!existing.some(row => row.workoutId === receipt.workoutId)) {
        if (actor.startedWorkouts?.includes(receipt.workoutId) ||
            actor.reservations?.some(item => item.workoutId === receipt.workoutId)) {
          actor.startedWorkouts = actor.startedWorkouts?.filter(id => id !== receipt.workoutId)
          actor.reservations = actor.reservations?.filter(item => item.workoutId !== receipt.workoutId)
          tx.put(accountKey(actor.snapshot.profile.id), actor)
        }
        await publishWorkout(tx, own, cmd.report, access.now)
      }
      return { view: own, receipt }
    }
    case 'view':
      break
    case 'createFamily': {
      requireManager(actor)
      if (actor.status !== 'needsFamily' || actor.familyId) throw new Denied('Ya tienes un grupo familiar.', 409)
      const household = { id: randomUUID(), name: cmd.household }
      const family: Family = { id: randomUUID(), name: cmd.name, households: [household], members: [] }
      joinFamily(tx, actor, family, household.id)
      tx.put(accountKey(actor.snapshot.profile.id), actor)
      break
    }
    case 'invite':
      invitationToken = await invite(tx, access, actor, cmd)
      break
    case 'revoke':
      await revoke(tx, actor, cmd.invitationId, access.now)
      break
    case 'transferAdmin':
      await transferAdmin(tx, actor, cmd)
      break
    case 'addHousehold':
    case 'move':
      await changeFamily(tx, actor, cmd)
      break
    case 'approveRecovery':
      await approveRecovery(tx, access, cmd.requestId, cmd.identityChecked)
      break
    case 'planner':
      await updatePlanner(tx, access, actor, cmd)
      break
    default:
      throw new Denied('La acción no está disponible.', 400)
  }
  const result: AccountResult = { view: await view(tx, access, actor) }
  if ((cmd.type === 'planner' || cmd.type === 'advanceWeek' || cmd.type === 'reschedule') &&
      actor.snapshot.active && actor.snapshot.active !== priorPlan) {
    await publishSchedule(tx, result.view, access.now)
  }
  if (invitationToken) result.invitationToken = invitationToken
  return result
}
