/**
 * Reading business documents — rows whose view already projects camelCase
 * child arrays (`lines`, `quotes`, …) as jsonb with every decimal as text.
 *
 * One generic mapper instead of one per document: the header columns are
 * renamed from snake_case, absent values are dropped so an optional field is
 * absent rather than null, and nothing else changes. The one check it makes is
 * the one that matters: a JSON number with a fraction, or beyond the safe
 * integers, means a decimal escaped its text cast and has already lost digits.
 */
import { CloudError } from './errors'

export interface DocumentRow {
  readonly id: string
  readonly [column: string]: unknown
}

function assertExact(value: unknown, path: string): void {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new CloudError('RECORD_INVALID', `${path} was returned as a JSON number, not as exact decimal text`)
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => assertExact(item, `${path}[${index}]`))
  } else if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) assertExact(child, `${path}.${key}`)
  }
}

const camel = (column: string): string => column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())

export function documentFromRow<T>(row: DocumentRow): T {
  const document: Record<string, unknown> = {}
  for (const [column, value] of Object.entries(row)) {
    if (value === null) continue
    assertExact(value, column)
    document[camel(column)] = value
  }
  return document as T
}

export interface NewestPage {
  readonly column: string
  readonly value: string
  /** An integer column that only grows. */
  readonly orderBy: string
  readonly before?: number
  readonly limit: number
}

/**
 * What a document gateway needs from the data gateway: complete reads, one
 * record, the newest rows of a long history, a whole history in one answer,
 * and one mutation. Kept to these so the document modules hold no transport
 * code of their own.
 */
export interface DocumentClient {
  list(view: string, columns: string, organizationId: string): Promise<DocumentRow[]>
  read(view: string, organizationId: string, id: string): Promise<DocumentRow>
  /** One page of the rows matching one column, newest first. Not a complete read, and not presented as one. */
  newest(view: string, organizationId: string, page: NewestPage): Promise<DocumentRow[]>
  /** Every row an export RPC answers with, as one JSON value, which `max_rows` cannot shorten. */
  whole(name: string, organizationId: string): Promise<DocumentRow[]>
  /** Calls an RPC that returns exactly one row of a view. */
  write(name: string, organizationId: string, parameters: Record<string, unknown>): Promise<DocumentRow>
}
