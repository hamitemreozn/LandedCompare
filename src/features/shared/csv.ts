/**
 * CSV for a spreadsheet on the user's own machine.
 *
 * Turkish Excel expects `;` between cells and `,` inside numbers, and reads
 * UTF-8 only behind a byte-order mark. A text cell that begins like a formula
 * is prefixed, because a product name must never run as one.
 */
import type { SupportedLocale } from '../../i18n'

export type CsvCell = { readonly text: string | undefined } | { readonly decimal: string | undefined }

export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[], locale: SupportedLocale): string {
  const separator = locale === 'tr' ? ';' : ','
  const quote = (value: string) => (/["\r\n;,]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value)
  const cell = (value: CsvCell): string => {
    if ('decimal' in value) return quote(locale === 'tr' ? (value.decimal ?? '').replace('.', ',') : (value.decimal ?? ''))
    const text = value.text ?? ''
    return quote(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text)
  }
  return `\uFEFF${[header.map((name) => quote(name)), ...rows.map((row) => row.map(cell))].map((line) => line.join(separator)).join('\r\n')}\r\n`
}

export function downloadCsv(fileName: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}
