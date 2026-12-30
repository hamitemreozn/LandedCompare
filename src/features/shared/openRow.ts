import type { MouseEvent as ReactMouseEvent } from 'react'

/**
 * A click anywhere on a row does what a click on the row's own link would.
 *
 * Done here and not by stretching the link over the row in CSS: Safari does
 * not treat a positioned `<tr>` as the link's frame, so the stretched link of
 * the last row covered the whole page, the menu included.
 *
 * The link stays the only control, so the keyboard and a screen reader find
 * exactly one. It is really clicked, so a new-tab click and the question about
 * unsaved work behave as they do on the link itself.
 */
export function openRow(event: ReactMouseEvent<HTMLElement>): void {
  if (!(event.target instanceof Element) || event.target.closest('a, button, input, select, textarea, label') !== null) return
  // Someone selecting text to copy it is not opening the record.
  if ((window.getSelection()?.toString() ?? '') !== '') return
  event.target.closest('tbody tr')?.querySelector('a.table__primary')?.dispatchEvent(new MouseEvent('click', {
    bubbles: true, cancelable: true, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey,
  }))
}
