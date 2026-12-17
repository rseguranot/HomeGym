// La autorización del sistema y la preferencia de esta instalación son independientes.
const key = (profileId: string) => 'hg-account-notifications:' + profileId

export function backgroundEnabled(profileId: string) {
  try {
    return localStorage.getItem(key(profileId)) === '1'
  } catch {
    return false
  }
}

export function setBackground(profileId: string, enabled: boolean) {
  if (enabled) localStorage.setItem(key(profileId), '1')
  else localStorage.removeItem(key(profileId))
}
