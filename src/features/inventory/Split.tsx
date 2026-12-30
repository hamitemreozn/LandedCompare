/** A quantity shown as the parts it is made of. The figures stand beside it; the bar only shows their proportion. */
import { parseExactDecimal } from '../../domain/monetary/decimal'
import type { SplitPart } from './splitParts'

export function Split({ parts, thin }: { readonly parts: readonly SplitPart[]; readonly thin?: boolean }) {
  const shown = parts.map((part) => ({ ...part, size: parseExactDecimal(part.value) })).filter((part) => part.size.gt(0))
  if (shown.length === 0) return thin === true ? null : <div className="split" aria-hidden="true" />
  return (
    <div className={thin === true ? 'split split--thin' : 'split'} aria-hidden="true">
      {shown.map((part) => <span key={part.kind} data-part={part.kind} style={{ flexGrow: part.size.div(shown.reduce((sum, other) => sum.plus(other.size), parseExactDecimal('0'))).toNumber() }} />)}
    </div>
  )
}
