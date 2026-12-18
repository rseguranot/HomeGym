import { Capacitor, registerPlugin } from '@capacitor/core'
import { decodePreferences, encodePreferences, loadPreferences, type Preferences } from './preferences'

const name = 'AndroidReminderPreferences'
const store = registerPlugin<{
  get(input: { profileId: string; initial?: string }): Promise<{ value: string | null }>
  set(input: { profileId: string; value: string }): Promise<void>
}>(name)

export const hasNativeDemoPreferences = () => Capacitor.isPluginAvailable(name)

export async function restoreNativeDemoPreferences(profileId: string): Promise<Preferences> {
  const initial = encodePreferences(loadPreferences(profileId))
  const { value } = await store.get({ profileId, initial })
  if (typeof value !== 'string') throw new Error('No se pudieron leer los avisos guardados en Android.')
  return decodePreferences(value)
}

export function saveNativeDemoPreferences(profileId: string, preferences: Preferences): Promise<void> {
  return store.set({ profileId, value: encodePreferences(preferences) })
}
