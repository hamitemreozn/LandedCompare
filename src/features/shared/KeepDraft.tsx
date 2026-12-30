import { useState } from 'react'
import { useUnsavedGuard } from './useUnsavedGuard'

/**
 * Put into a form, asks before what was typed into it is lost to a link or a
 * search. The form's own "cancel" does not ask: it says what it does.
 *
 * `draft` is everything the form holds. Give it a new `key` when the form
 * starts over from a stored record.
 */
export function KeepDraft({ draft }: { readonly draft: unknown }) {
  const text = JSON.stringify(draft)
  const [start] = useState(text)
  return useUnsavedGuard(text !== start).dialog
}
