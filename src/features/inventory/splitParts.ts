/** The parts a quantity is made of, in the order the bar shows them. */
import type { StockPosition } from '../../cloud'

export type SplitKind = 'free' | 'held' | 'notShipped' | 'inTransit' | 'inCustoms' | 'arrived'
export interface SplitPart { readonly kind: SplitKind; readonly value: string }

export const INCOMING_PARTS = ['notShipped', 'inTransit', 'inCustoms', 'arrived'] as const

/** What is on the shelf, as free and held back. More held than there is leaves nothing free. */
export function shelfParts(row: StockPosition): readonly SplitPart[] {
  return row.available.startsWith('-') ? [{ kind: 'held', value: row.physical }] : [{ kind: 'free', value: row.available }, { kind: 'held', value: row.reserved }]
}
