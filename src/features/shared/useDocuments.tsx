/** Loading, acting on and confirming operational documents — the same three steps on every screen. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isCloudError } from '../../cloud'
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

export interface Action {
  readonly busy: boolean
  readonly failure: unknown
  /**
   * Runs one write. When the server says stock would run short, asks, and on
   * a yes runs it again with `confirmed` true.
   */
  readonly run: (write: (confirmed: boolean) => Promise<void>) => void
  readonly clear: () => void
  readonly dialog: ReactNode
}

export function useAction(): Action {
  const { t } = useTranslation()
  const describe = useDataErrorMessage()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<unknown>()
  const [asking, setAsking] = useState<{ reason: unknown; write: (confirmed: boolean) => Promise<void> }>()

  const attempt = useCallback(async (write: (confirmed: boolean) => Promise<void>, confirmed: boolean) => {
    setBusy(true)
    setFailure(undefined)
    try {
      await write(confirmed)
    } catch (cause) {
      if (!confirmed && isCloudError(cause) && (cause.code === 'NEGATIVE_STOCK' || cause.code === 'RESERVED_STOCK')) setAsking({ reason: cause, write })
      else setFailure(cause)
    } finally {
      setBusy(false)
    }
  }, [])
  const run = useCallback((write: (confirmed: boolean) => Promise<void>) => void attempt(write, false), [attempt])
  const clear = useCallback(() => setFailure(undefined), [])
  const cancel = useCallback(() => setAsking(undefined), [])

  return {
    busy, failure, run, clear,
    dialog: asking === undefined ? null : (
      <ConfirmDialog
        title={t('operations.confirm.title')} body={t('operations.confirm.body', { reason: describe(asking.reason) })} note={t('operations.confirm.note')}
        confirmLabel={t('operations.confirm.go')} cancelLabel={t('common.cancel')}
        onConfirm={() => { setAsking(undefined); void attempt(asking.write, true) }} onCancel={cancel}
      />
    ),
  }
}
