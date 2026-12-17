import { Denied, type Tx, type Store } from './port'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  DynamoDBDocumentClient,
  GetCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb'
import { randomUUID } from 'node:crypto'

type Row = { pk: string; rev: string; value: unknown }
type Reads = Map<string, Row | undefined>
type Writes = Map<string, unknown>
export interface Adapter {
  read(key: string): Promise<Row | undefined>
  commit(reads: Reads, writes: Writes): Promise<boolean>
}

// Una revisión aleatoria evita reutilizar una revisión antigua al borrar y volver a crear una clave.
export function transactional(adapter: Adapter): Store {
  return {
    async run<T>(fn: (tx: Tx) => Promise<T>) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const reads: Reads = new Map(),
          writes: Writes = new Map()
        async function load(pk: string) {
          if (!reads.has(pk)) reads.set(pk, await adapter.read(pk))
          return reads.get(pk)
        }
        const tx: Tx = {
          async get<T>(pk: string) {
            const v = writes.has(pk) ? writes.get(pk) : (await load(pk))?.value
            return structuredClone(v) as T | undefined
          },
          put(pk, value) {
            if (value === undefined) throw new Error('Valor ausente')
            writes.set(pk, structuredClone(value))
          },
          remove(pk) {
            writes.set(pk, undefined)
          },
        }
        const result = await fn(tx)
        for (const key of writes.keys()) await load(key)
        if (reads.size > 100) throw new Denied('La operación excede el límite de registros.', 409)
        if (await adapter.commit(reads, writes)) return result
        await new Promise((resolve) => setTimeout(resolve, Math.random() * 10 * 2 ** attempt))
      }
      throw new Denied('El grupo está cambiando. Actualiza e intenta de nuevo.', 409)
    },
  }
}

export function memoryStore() {
  const rows = new Map<string, Row>()
  return transactional({
    async read(key) {
      return structuredClone(rows.get(key))
    },
    async commit(reads, writes) {
      for (const [key, item] of reads) if (rows.get(key)?.rev !== item?.rev) return false
      for (const [pk, value] of writes) {
        if (value === undefined) rows.delete(pk)
        else rows.set(pk, { pk, rev: randomUUID(), value: structuredClone(value) })
      }
      return true
    },
  })
}

export function dynamoStore(
  TableName: string,
  client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  }),
) {
  if (!TableName) throw new Error('Falta tabla de cuentas')
  return transactional({
    async read(pk) {
      const response = await client.send(new GetCommand({ TableName, Key: { pk }, ConsistentRead: true }))
      return response.Item as Row | undefined
    },
    async commit(reads, writes) {
      if (!reads.size) return true
      const TransactItems: NonNullable<TransactWriteCommandInput['TransactItems']> = []
      for (const [pk, row] of reads) {
        const guard = row
          ? { ConditionExpression: 'rev = :rev', ExpressionAttributeValues: { ':rev': row.rev } }
          : { ConditionExpression: 'attribute_not_exists(pk)' }
        const key = { TableName, Key: { pk }, ...guard }
        if (!writes.has(pk)) TransactItems.push({ ConditionCheck: key })
        else if (writes.get(pk) === undefined) TransactItems.push({ Delete: key })
        else
          TransactItems.push({
            Put: { TableName, Item: { pk, rev: randomUUID(), value: writes.get(pk) }, ...guard },
          })
      }
      try {
        await client.send(new TransactWriteCommand({ TransactItems }))
        return true
      } catch (error) {
        const e = error as { name?: string; CancellationReasons?: Array<{ Code?: string }> }
        if (
          e.name === 'TransactionCanceledException' &&
          e.CancellationReasons?.some(
            (x) => x.Code === 'ConditionalCheckFailed' || x.Code === 'TransactionConflict',
          )
        )
          return false
        throw error
      }
    },
  })
}
