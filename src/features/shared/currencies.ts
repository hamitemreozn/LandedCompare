import type { SupportedLocale } from '../../i18n'

/** The currencies offered by name. Any stored code is still shown and kept. */
export const CURRENCIES = [
  'TRY', 'USD', 'EUR', 'GBP', 'CHF', 'CNY', 'JPY', 'KRW', 'INR', 'SEK', 'DKK', 'NOK', 'PLN', 'AED', 'SAR', 'CAD', 'AUD',
] as const

export function currencyOptions(locale: SupportedLocale, current?: string): { value: string; label: string }[] {
  const names = new Intl.DisplayNames([locale], { type: 'currency' })
  const codes = current === undefined || (CURRENCIES as readonly string[]).includes(current) ? CURRENCIES : [current, ...CURRENCIES]
  return codes.map((code) => ({ value: code, label: `${code} — ${names.of(code) ?? code}` }))
}

/** A starting suggestion for the digits field; the user sees it and can change it. */
export function suggestedMinorUnit(currency: string): string {
  return String(new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2)
}
