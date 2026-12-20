type PilotSettings = {
  rows: unknown
  environment: Readonly<Record<string, string | undefined>>
  pilotOrigin: string
  demoOrigin: string
}

export function verifyPilotOutputs(settings: PilotSettings): Record<string, string>
export function verifyPilotLive(settings: PilotSettings & { androidManifest?: unknown }, request?: typeof fetch): Promise<void>
