import { describe, expect, it } from 'vitest'
import { formatAmount, formatDate, formatExact, formatPercent } from './exactFormat'
import { readExact } from './exactInput'

describe('exact display', () => {
  it('groups digits without passing them through a number', () => {
    expect(formatExact('12345678901234567890.0047', 'tr')).toBe('12.345.678.901.234.567.890,0047')
    expect(formatExact('12345678901234567890.0047', 'en')).toBe('12,345,678,901,234,567,890.0047')
  })
  it('keeps every significant digit and drops only trailing zeros', () => {
    expect(formatExact('0.0047', 'en')).toBe('0.0047')
    expect(formatExact('100.100', 'en')).toBe('100.1')
    expect(formatExact('100', 'en', 2)).toBe('100.00')
    expect(formatExact('-1234.5', 'tr')).toBe('−1.234,5')
  })
  it('names the currency by its code', () => {
    expect(formatAmount('1234.5', 'USD', 'tr')).toBe('1.234,50 USD')
    expect(formatAmount('0.0047', 'EUR', 'en')).toBe('0.0047 EUR')
  })
  it('formats dates with no time zone and percentages per language', () => {
    expect(formatDate('2026-12-01', 'tr')).toBe('01.12.2026')
    expect(formatPercent('5.5', 'tr')).toBe('%5,5')
    expect(formatPercent('5.5', 'en')).toBe('5.5%')
  })
})

describe('exact input', () => {
  it('returns canonical text, or the reason it cannot', () => {
    expect(readExact('12,5', 'tr')).toEqual({ ok: true, value: '12.5' })
    expect(readExact('', 'tr')).toEqual({ ok: true, value: undefined })
    expect(readExact('', 'tr', { required: true })).toEqual({ ok: false, messageKey: 'form.requiredField' })
    expect(readExact('0', 'tr')).toEqual({ ok: false, messageKey: 'form.mustBePositive' })
    expect(readExact('0', 'tr', { allowZero: true })).toEqual({ ok: true, value: '0' })
    expect(readExact('1.500', 'tr')).toEqual({ ok: false, messageKey: 'form.ambiguousSeparator' })
    expect(readExact('-3', 'tr')).toEqual({ ok: false, messageKey: 'form.mustBeNumber' })
  })
})
