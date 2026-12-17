// El identificador del perfil no contiene el correo. La marca solo invalida vistas
// del mismo origen. Los permisos de operaciones remotas los comprueba el servidor.
export const endKey = 'hg-account-ended'
export const membershipKey = (id: string) => 'hg-membership-changed:' + id

export function notifyMembershipChange(id: string) {
  localStorage.setItem(membershipKey(id), crypto.getRandomValues(new Uint32Array(4)).join('-'))
}

export function watchAccountRevision(id: string) {
  if (typeof localStorage === 'undefined') return () => {}
  const read = () => [localStorage.getItem(endKey), localStorage.getItem(membershipKey(id))]
  const [session, membership] = read()
  return () => {
    const [current, group] = read()
    if (current !== session || group !== membership)
      throw new Error('La sesión o el hogar cambió. Vuelve a abrir el menú.')
  }
}
