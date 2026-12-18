export function verifyPilotOutputs(settings: {
  rows: unknown
  environment: Readonly<Record<string, string | undefined>>
  pilotOrigin: string
  demoOrigin: string
}): void
