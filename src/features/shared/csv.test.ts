import { describe, expect, it } from 'vitest'
import { toCsv } from './csv'

describe('toCsv', () => {
  it('writes what Turkish Excel reads: a BOM, semicolons and decimal commas', () => {
    expect(toCsv(['Ürün', 'Miktar'], [[{ text: 'Eldiven; M "yeni"' }, { decimal: '-1234.5' }], [{ text: undefined }, { decimal: undefined }]], 'tr'))
      .toBe('\uFEFFÜrün;Miktar\r\n"Eldiven; M ""yeni""";"-1234,5"\r\n;\r\n')
  })
  it('keeps the point and uses commas in English', () => {
    expect(toCsv(['a', 'b'], [[{ text: 'x' }, { decimal: '1.5' }]], 'en')).toBe('\uFEFFa,b\r\nx,1.5\r\n')
  })
  it('never lets a name run as a formula', () => {
    expect(toCsv(['a'], [[{ text: '=HYPERLINK("x")' }], [{ text: '+1' }]], 'en')).toBe('\uFEFFa\r\n"\'=HYPERLINK(""x"")"\r\n\'+1\r\n')
  })
})
