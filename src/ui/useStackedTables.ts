import { useEffect, type RefObject } from 'react'

function nameCells(root: HTMLElement): void {
  for (const table of root.querySelectorAll('table')) {
    const names = [...table.querySelectorAll('thead th')].map((heading) => heading.firstChild?.textContent?.trim() ?? '')
    for (const row of table.querySelectorAll('tbody tr')) {
      ;[...row.children].forEach((cell, index) => {
        const name = names[index] ?? ''
        if (cell.getAttribute('data-label') !== name) cell.setAttribute('data-label', name)
      })
    }
  }
}

/**
 * On a phone a table is shown as cards, each figure beside the name of its
 * column (components.css). This puts those names on the cells, once, for
 * every table inside `root`, so that no table has to repeat its headings.
 */
export function useStackedTables(root: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const element = root.current
    if (!active || element === null) return
    nameCells(element)
    const observer = new MutationObserver(() => nameCells(element))
    observer.observe(element, { childList: true, subtree: true, characterData: true })
    return () => observer.disconnect()
  }, [root, active])
}
