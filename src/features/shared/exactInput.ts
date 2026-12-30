/**
 * Reading a typed amount, once, for every operational form.
 *
 * `parseDecimalInput` resolves the separator for the current locale and
 * refuses the ambiguous shape; the domain type then decides whether the text
 * is a value at all. What comes back is canonical decimal text — never a
 * JavaScript number.
 */
import { Quantity } from '../../domain/quantity/Quantity'
import type { SupportedLocale } from '../../i18n'
import { parseDecimalInput } from './decimalInput'

export type ExactInput =
  | { readonly ok: true; readonly value: string | undefined }
  | { readonly ok: false; readonly messageKey: string }

export interface ExactInputRules {
  readonly required?: boolean
  readonly allowZero?: boolean
}

export function readExact(text: string, locale: SupportedLocale, rules: ExactInputRules = {}): ExactInput {
  if (text.trim() === '') {
    return rules.required === true ? { ok: false, messageKey: 'form.requiredField' } : { ok: true, value: undefined }
  }
  const parsed = parseDecimalInput(text, locale)
  if (!parsed.ok) {
    return { ok: false, messageKey: parsed.reason === 'AMBIGUOUS_SEPARATOR' ? 'form.ambiguousSeparator' : 'form.mustBeNumber' }
  }
  const quantity = Quantity.fromString(parsed.canonical)
  if (quantity.isZero() && rules.allowZero !== true) return { ok: false, messageKey: 'form.mustBePositive' }
  return { ok: true, value: quantity.toDecimalString() }
}
