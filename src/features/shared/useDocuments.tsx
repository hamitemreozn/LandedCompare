/** Loading, acting on and confirming operational documents — the same three steps on every screen. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CONFIRMABLE_REFUSALS, isCloudError, type CloudError, type ConfirmableRefusal, type Confirmed } from '../../cloud'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { useDataErrorMessage } from './useDataErrorMessage'

/** The user's own calendar date, which is the date they mean by "today". */
export function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export interface Loaded<T> {
  readonly data?: T
  readonly failure?: unknown
  readonly reload: () => void
  /** Puts an answer a write already returned on screen, without a second read. */
  readonly replace: (data: T) => void
}

/** `load` must be stable (useCallback). A slower, older answer never replaces a newer one. */
export function useLoaded<T>(load: () => Promise<T>): Loaded<T> {
  const [data, setData] = useState<T>()
  const [failure, setFailure] = useState<unknown>()
  const turn = useRef(0)
  const reload = useCallback(() => {
    const mine = (turn.current += 1)
    load().then(
      (loaded) => { if (turn.current === mine) { setData(loaded); setFailure(undefined) } },
      (cause: unknown) => { if (turn.current === mine) setFailure(cause) },
    )
  }, [load])
  useEffect(() => {
    reload()
    return () => { turn.current += 1 }
  }, [reload])
  const replace = useCallback((next: T) => { turn.current += 1; setData(next); setFailure(undefined) }, [])
  return { data, failure, reload, replace }
}

/** A write that is told which risks the user has accepted so far. */
type Write = (confirmed: Confirmed) => Promise<void>

export interface Action {
  readonly busy: boolean
  readonly failure: unknown
  /**
   * Runs one write. When the server names a risk, asks about that risk, and on
   * a yes runs it again with it accepted. A second risk is a second question.
   */
  readonly run: (write: Write) => void
  readonly clear: () => void
  readonly dialog: ReactNode
}

function confirmable(cause: unknown, confirmed: Confirmed): cause is CloudError & { readonly code: ConfirmableRefusal } {
  return isCloudError(cause) && (CONFIRMABLE_REFUSALS as readonly string[]).includes(cause.code) && !(confirmed as readonly string[]).includes(cause.code)
}

export function useAction(): Action {
  const { t } = useTranslation()
  const describe = useDataErrorMessage()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<unknown>()
  const [asking, setAsking] = useState<{ reason: CloudError; accept: Confirmed; write: Write }>()

  const attempt = useCallback(async (write: Write, confirmed: Confirmed) => {
    setBusy(true)
    setFailure(undefined)
    try {
      await write(confirmed)
    } catch (cause) {
      if (confirmable(cause, confirmed)) setAsking({ reason: cause, accept: [...confirmed, cause.code], write })
      else setFailure(cause)
    } finally {
      setBusy(false)
    }
  }, [])
  const run = useCallback((write: Write) => void attempt(write, []), [attempt])
  const clear = useCallback(() => setFailure(undefined), [])
  const cancel = useCallback(() => setAsking(undefined), [])
  const products = asking?.reason.details?.products

  return {
    busy, failure, run, clear,
    dialog: asking === undefined ? null : (
      <ConfirmDialog
        key={asking.reason.code} title={t('operations.confirm.title')}
        body={t(products === undefined ? 'operations.confirm.body' : 'operations.confirm.bodyFor', { reason: describe(asking.reason), products })}
        note={asking.reason.code === 'NEGATIVE_STOCK' || asking.reason.code === 'RESERVED_STOCK' ? t('operations.confirm.note') : undefined}
        confirmLabel={t('operations.confirm.go')} cancelLabel={t('common.cancel')}
        onConfirm={() => { setAsking(undefined); void attempt(asking.write, asking.accept) }} onCancel={cancel}
      />
    ),
  }
}
