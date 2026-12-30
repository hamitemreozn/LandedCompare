/** Where the goods are, on each document: the marked stop, the sentence under it, and the one action that moves it on. */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { DocumentRow } from '../cloud/documents'
import type { StockPosition } from '../cloud'
import { renderApp, type AppHarness } from '../test/appHarness'
import { createMemoryCloudGateway } from '../test/memoryCloud'
import { IDS, inboundRow, orderRow, outboundRow, stockRow } from '../test/operationRows'
import { Split } from './inventory/Split'
import { shelfParts } from './inventory/splitParts'

type Journey = Awaited<ReturnType<typeof open>>
let harness: AppHarness | undefined
afterEach(async () => { await harness?.destroy(); harness = undefined })

async function open(hash: string, view: string, row: DocumentRow) {
  const gateway = createMemoryCloudGateway()
  gateway.documents.put(view, row)
  gateway.documents.on('set_inbound_shipment_status', (input) => gateway.documents.put('inbound_shipments', inboundRow({ version: 2, status: input.p_status })))
  harness = await renderApp({ gateway, hash })
  return within(await screen.findByRole('region', { name: 'Mal nerede' }))
}
const here = (journey: Journey) => journey.getAllByRole('listitem').find((stop) => stop.getAttribute('aria-current') === 'step')?.textContent
const actions = (journey: Journey) => journey.queryAllByRole('button').filter((button) => button.className.includes('primary')).map((button) => button.textContent)
const line = (values: object) => [{ ...(orderRow().lines as object[])[0], ...values }]

describe('an order', () => {
  it.each([
    ['is being written', { status: 'DRAFT', code: null, shipment_progress: 'NONE' }, /^Yazılıyor/, 'Siparişi ver'],
    ['is at the supplier', { shipment_progress: 'NONE' }, /^Tedarikçide/, 'Sevkiyat oluştur'],
    ['is partly on the way', { shipment_progress: 'PARTIAL' }, /^Yolda/, 'Sevkiyat oluştur'],
  ])('%s', async (_, values, stop, action) => {
    const journey = await open(`#/purchases/${IDS.order}`, 'purchase_orders', orderRow(values))
    expect(here(journey)).toMatch(stop)
    expect(actions(journey)).toEqual([action])
  })

  it('leads to its shipments once everything is on the way', async () => {
    const journey = await open(`#/purchases/${IDS.order}`, 'purchase_orders', orderRow({ shipment_progress: 'FULL', lines: line({ shippedStockQuantity: '1000', leftToShipStockQuantity: '0' }) }))
    expect(journey.getByRole('link', { name: 'Gelen sevkiyatları aç' })).toHaveAttribute('href', '#/inbound')
  })
})

describe('an incoming shipment', () => {
  it.each([
    ['PLANNED', /^Tedarikçide/, 'Yola çıktı'], ['IN_TRANSIT', /^Yolda/, 'Kapıya geldi'], ['IN_CUSTOMS', /^Gümrükte/, 'Kapıya geldi'], ['ARRIVED', /^Kapıda/, 'Mal kabul yap'],
  ])('%s shows where it is and what comes next', async (status, stop, action) => {
    const journey = await open(`#/inbound/${IDS.shipment}`, 'inbound_shipments', inboundRow({ status }))
    expect(here(journey)).toMatch(stop)
    expect(actions(journey)).toEqual([action])
  })

  it('is marked as departed on the chosen day, in one step', async () => {
    const journey = await open(`#/inbound/${IDS.shipment}`, 'inbound_shipments', inboundRow({ status: 'PLANNED', actual_arrival_date: null }))
    fireEvent.change(journey.getByLabelText('Tarih'), { target: { value: '2027-01-04' } })
    await harness!.user.click(journey.getByRole('button', { name: 'Yola çıktı' }))
    await waitFor(() => expect(harness!.gateway.documents.calls.at(-1)).toMatchObject({ name: 'set_inbound_shipment_status', parameters: { p_status: 'IN_TRANSIT', p_date: '2027-01-04' } }))
  })

  it('does not pass off the expected arrival as the real one', async () => {
    const journey = await open(`#/inbound/${IDS.shipment}`, 'inbound_shipments', inboundRow({ status: 'IN_TRANSIT', eta: '2027-01-09', actual_arrival_date: null }))
    expect(journey.getByText('beklenen 09.01.2027')).toBeInTheDocument()
  })

  it('asks before it is completed with goods still missing', async () => {
    const journey = await open(`#/inbound/${IDS.shipment}`, 'inbound_shipments', inboundRow({ receipt_progress: 'PARTIAL' }))
    await harness!.user.click(journey.getByRole('button', { name: 'Sevkiyatı tamamla' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Kalanı beklemeden tamamlansın mı?' }))
    expect(harness!.gateway.documents.calls.some((call) => call.name === 'set_inbound_shipment_status')).toBe(false)
    await harness!.user.click(dialog.getByRole('button', { name: 'Sevkiyatı tamamla' }))
    await waitFor(() => expect(harness!.gateway.documents.calls.at(-1)).toMatchObject({ parameters: { p_status: 'CLOSED' } }))
  })
})

describe('a customer shipment', () => {
  it.each([['DRAFT', /^Depoda/, 'Sevk et'], ['DISPATCHED', /^Yolda/, 'Teslim edildi']])('%s shows where it is and what comes next', async (status, stop, action) => {
    const journey = await open(`#/outbound/${IDS.outbound}`, 'outbound_shipments', outboundRow({ status, dispatched_on: status === 'DRAFT' ? null : '2026-12-30' }))
    expect(here(journey)).toMatch(stop)
    expect(actions(journey)[0]).toMatch(new RegExp(action))
  })

  it('is finished at the customer', async () => {
    const journey = await open(`#/outbound/${IDS.outbound}`, 'outbound_shipments', outboundRow({ status: 'DELIVERED', dispatched_on: '2026-12-30', delivered_date: '2026-12-31' }))
    expect(here(journey)).toBeUndefined()
    expect(journey.getAllByRole('listitem').every((stop) => stop.dataset.state === 'done')).toBe(true)
  })
})

describe('the bar of a quantity', () => {
  const parts = (values: Partial<StockPosition>) => shelfParts({ physical: '100', reserved: '30', available: '70', ...values } as StockPosition)

  it('splits the shelf into free and held back', () => {
    const { container } = render(<Split parts={parts({})} />)
    expect([...container.querySelectorAll<HTMLElement>('[data-part]')].map((part) => [part.dataset.part, part.style.flexGrow])).toEqual([['free', '0.7'], ['held', '0.3']])
  })

  it('shows nothing free when more is promised than there is', () => {
    expect(parts({ reserved: '130', available: '-30' })).toEqual([{ kind: 'held', value: '100' }])
  })
})

it('names each figure of a table on a phone, where the headings are gone', async () => {
  const before = window.matchMedia
  window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
  try {
    const gateway = createMemoryCloudGateway()
    gateway.documents.put('stock', stockRow())
    harness = await renderApp({ gateway, hash: '#/inventory' })
    const row = (await screen.findByText('Eldiven')).closest('tr')!
    await waitFor(() => expect([...row.children].map((cell) => cell.getAttribute('data-label')).slice(1, 4)).toEqual(['Fiziksel', 'Ayrılmış', 'Kullanılabilir']))
  } finally {
    window.matchMedia = before
  }
})
