import { Capacitor, registerPlugin } from '@capacitor/core'

type Selection = { status: 'verified'; ticket: string } | { status: 'cancelled' }
type Installer = { status: 'opened' | 'permission-required' }

const android = registerPlugin<{
  selectAndVerify(release: { version: string; sha256: string }): Promise<Selection>
  openInstaller(input: { ticket: string }): Promise<Installer>
}>('AndroidUpdate')

export function nativeAndroidUpdateAvailable(): boolean {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('AndroidUpdate')
}

export async function selectAndroidUpdate({ version, sha256 }: { version: string; sha256: string }): Promise<Selection> {
  if (!nativeAndroidUpdateAvailable()) throw new Error('La verificación de APK no está disponible.')
  const result = await android.selectAndVerify({ version, sha256 })
  if (result?.status === 'cancelled') return result
  if (result?.status === 'verified' && typeof result.ticket === 'string' && result.ticket) return result
  throw new Error('Android no devolvió una verificación válida.')
}

export async function openAndroidInstaller(ticket: string): Promise<Installer> {
  if (!nativeAndroidUpdateAvailable()) throw new Error('El instalador no está disponible.')
  const result = await android.openInstaller({ ticket })
  if (result?.status === 'opened' || result?.status === 'permission-required') return result
  throw new Error('Android no devolvió un estado del instalador válido.')
}
