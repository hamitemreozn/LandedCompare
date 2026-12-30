/**
 * Showing an exact decimal without passing it through a JavaScript number.
 *
 * `Intl.NumberFormat` on `Number(text)` is fine for a price and wrong for a
 * 20-digit quantity. Grouping and the decimal mark are all a locale changes
 * about a plain decimal, so they are applied to the text itself.
 */
import type { SupportedLocale } from '../../i18n'

export function formatExact(value: string, locale: SupportedLocale, minimumFraction = 0): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value)
  if (match === null) return value
  const [, sign, whole, rawFraction = ''] = match as unknown as [string, string, string, string | undefined]
  const [group, decimal] = locale === 'tr' ? ['.', ','] : [',', '.']
  const fraction = rawFraction.replace(/0+$/, '').padEnd(minimumFraction, '0')
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, group!)
  return `${sign === '-' ? '−' : ''}${grouped}${fraction === '' ? '' : decimal + fraction}`
}

/** An amount with its ISO code: unambiguous where `$` is not. */
export function formatAmount(value: string, currency: string, locale: SupportedLocale, minorUnit = 2): string {
  return `${formatExact(value, locale, minorUnit)} ${currency}`
}

/** A calendar date (`YYYY-MM-DD`) as the locale writes it, with no time zone involved. */
export function formatDate(value: string | undefined, locale: SupportedLocale): string {
  if (value === undefined) return '—'
  const [year, month, day] = value.split('-')
  return locale === 'tr' ? `${day}.${month}.${year}` : value
}

/** `%5` in Turkish, `5%` in English. `value` is already the percentage, not a fraction. */
export function formatPercent(value: string, locale: SupportedLocale): string {
  const text = formatExact(value, locale)
  return locale === 'tr' ? `%${text}` : `${text}%`
}
