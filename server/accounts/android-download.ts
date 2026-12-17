import { Denied, type Access, type Tx } from '../port'
import { familyOf, identify } from './model'

const denied = () => new Denied('La descarga de Android no está disponible para esta cuenta.')

/** La identidad viene de la sesión verificada. La lista de familias la configura el servidor. */
export async function authorizeAndroidDownload(
  tx: Tx,
  access: Access,
  allowedFamilyIds?: ReadonlySet<string>,
): Promise<{ profileId: string; familyId: string }> {
  if (!allowedFamilyIds?.size) throw denied()

  // identify puede inicializar la cuenta propietaria en otros flujos.
  // Una consulta de descarga exige una cuenta existente y nunca escribe.
  const actor = await identify({
    get: key => tx.get(key),
    put() { throw denied() },
    remove() { throw denied() },
  }, access)
  if (actor?.status !== 'active' || !actor.familyId || !allowedFamilyIds.has(actor.familyId)) {
    throw denied()
  }

  const family = await familyOf(tx, actor)
  const { id: profileId } = actor.snapshot.profile
  const [member, duplicate] = family.members.filter(row => row.id === profileId)
  if (!member || duplicate || member.role !== actor.role || !member.householdId ||
      family.households.filter(row => row.id === member.householdId).length !== 1) {
    throw denied()
  }
  return { profileId, familyId: family.id }
}
