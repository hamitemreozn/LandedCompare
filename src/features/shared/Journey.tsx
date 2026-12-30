/**
 * Where the goods of one document are, and what happens next.
 *
 * The stops are places, not statuses: "at the supplier, on the way, in the
 * warehouse" needs no explaining, and the status word stays beside the title
 * for those who know it. Under them stands one sentence with the one action
 * that moves the document on; everything else on the screen is quieter.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface Stop {
  readonly key: string
  readonly label: string
  /** A date or a remark under the name. */
  readonly note?: string
}

export function Journey({ stops, current, next, children, other }: {
  readonly stops: readonly Stop[]
  /** The stop the goods are at. `stops.length` when the way is finished. */
  readonly current: number
  readonly next: { readonly title: string; readonly body?: string }
  /** The controls that take it to the next stop. */
  readonly children?: ReactNode
  /** Rarely needed controls, folded away under the rest. */
  readonly other?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <section className="journey" aria-label={t('guide.journey.label')}>
      <ol className="stops">
        {stops.map((stop, index) => {
          const state = index < current ? 'done' : index === current ? 'current' : 'next'
          return (
            <li key={stop.key} className="stop" data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="stop__label">{stop.label}<span className="visually-hidden"> ({t(`guide.journey.${state}`)})</span></span>
              {stop.note === undefined ? null : <span className="stop__note">{stop.note}</span>}
            </li>
          )
        })}
      </ol>
      <div className="journey__next">
        <p className="journey__text"><strong>{next.title}</strong>{next.body === undefined ? null : <span>{next.body}</span>}</p>
        {children === undefined || children === null ? null : <div className="journey__action">{children}</div>}
        {other}
      </div>
    </section>
  )
}
