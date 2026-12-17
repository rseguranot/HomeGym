export const photoDatesChanged = 'homegym:photo-dates'
export const demoExampleDates = ['2026-12-03', '2026-12-17', '2026-12-10'] as const

function demoPhotoKey(profileId: string) {
  if (!profileId.trim()) throw new Error('Falta el perfil de la demo.')
  return 'hg-demo-progress-photo:third:' + profileId
}

export function demoPhotoDates(profileId: string): readonly string[] {
  const added = localStorage.getItem(demoPhotoKey(profileId)) === '1'
  return added ? demoExampleDates : demoExampleDates.slice(0, 2)
}

export function markDemoPhotoAdded(profileId: string) {
  localStorage.setItem(demoPhotoKey(profileId), '1')
  window.dispatchEvent(new Event(photoDatesChanged))
}
