export const pilotStaticPath: RegExp
export const pilotAndroidUpdatePath: '/updates/android.json'
export const androidAppOrigin: 'https://localhost'
export function readPilotAndroidManifest(value: unknown): { version: string; url: string; sha256: string }
