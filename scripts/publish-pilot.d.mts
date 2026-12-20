type Aws = (service: string, command: string, ...args: string[]) => Promise<unknown>
type Artifact = { file: string; type: string; checksum: string }

export function pilotDestination(aws: Aws, account?: string, region?: string): Promise<{
  bucket: string; pilotOrigin: string; rows: unknown
}>
export function pilotFiles(directory: string): Promise<{ files: Map<string, Artifact>; entry: string }>
export function uploadPilot(aws: Aws, target: { bucket: string; account: string }, files: Map<string, Artifact>): Promise<void>
