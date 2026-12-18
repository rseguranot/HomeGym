import type { AccountErrorCode, Identity } from '../src/contracts/accounts'
export interface Tx {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): void
  remove(key: string): void
}
export interface Store {
  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T>
}
export interface Access {
  identity: Identity
  ownerSub: string
  now: number
  allowTeens: boolean
  allowCrossAccountRecovery?: boolean
}
export class Denied extends Error {
  constructor(
    message: string,
    readonly status = 403,
    readonly code?: AccountErrorCode,
  ) {
    super(message)
  }
}
