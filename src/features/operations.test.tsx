/** The operational screens: what they show, what they send, and what they refuse to send. */
import { afterEach, describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { CloudError } from '../cloud'
import { renderApp, type AppHarness } from '../test/appHarness'
import { createMemoryCloudGateway, TEST_ORGANIZATION_ID as ORG } from '../test/memoryCloud'
import { IDS, inboundRow, movementRow, orderRow, outboundRow, reservationRow, stockRow } from '../test/operationRows'

let harness: AppHarness
afterEach(async () => { await harness?.destroy() })

async function open(hash: string, prepare: (gateway: ReturnType<typeof createMemoryCloudGateway>) => void = () => {}): Promise<void> {
  const gateway = createMemoryCloudGateway()
  await gateway.catalog.createProduct(ORG, { id: IDS.product, sku: 'ELD-M', name: 'Eldiven', stockUnit: 'PIECE' })
  await gateway.catalog.createSupplier(ORG, { id: IDS.supplier, displayName: 'Tedarikçi 1' })
  await gateway.catalog.createCustomer(ORG, { id: IDS.customer, displayName: 'Hastane' })
  await gateway.catalog.createCustomer(ORG, { id: IDS.otherCustomer, displayName: 'Klinik' })
  prepare(gateway)
  harness = await renderApp({ gateway, hash })
}
const calls = (name: string) => harness.gateway.documents.calls.filter((call) => call.name === name).map((call) => call.parameters)
const click = async (name: string | RegExp, within_: HTMLElement = document.body) => harness.user.click(await within(within_).findByRole('button', { name }))
/** The form's own listbox, as opposed to the plain select inside a table row. */
async function choose(label: string, option: string): Promise<void> {
  await harness.user.click(await screen.findByRole('combobox', { name: label }))
  await harness.user.click(await screen.findByRole('option', { name: option }))
}
async function enter(label: string | RegExp, text: string): Promise<void> {
  const input = await screen.findByLabelText(label)
  await harness.user.clear(input)
  await harness.user.type(input, text)
}

describe('stock', () => {
  it('shows incoming goods as part of what is on order, not as another total', async () => {
    await open('#/inventory', ({ documents }) => documents.put('stock', stockRow()))
    const row = await screen.findByRole('row', { name: /Eldiven/ })
    expect(within(row).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['EldivenELD-M · Adet', '100', '30', '70', '500', 'Yola çıkmadı: 200 · Yolda: 300'])
  })

  it('enters goods that are already here, as the opening balance first and as an addition later', async () => {
    let row = stockRow({ physical: '0', reserved: '0', available: '0', movement_count: 0 })
    await open('#/inventory', ({ documents }) => {
      documents.put('stock', row)
      documents.on('post_stock_movement', (input) => {
        row = stockRow({ physical: input.p_type === 'OPENING_BALANCE' ? '40' : '52', movement_count: 1 })
        documents.put('stock', row)
        return row
      })
    })
    await harness.user.click(await screen.findByRole('link', { name: 'Stok Girişi' }))
    await enter('Ürün', 'ELD-M')
    await enter(/^Eklenecek miktar \(Adet\)/, '40')
    expect(screen.getByText('Kaydedince 40 Adet olacak.')).toBeInTheDocument()
    await click('Stoğa ekle')
    expect(await screen.findByText(/Eldiven: 40 Adet eklendi. Stokta şimdi 40 Adet var/)).toBeInTheDocument()
    expect(screen.getByLabelText('Ürün')).toHaveValue('')

    await enter('Ürün', 'ELD-M')
    await screen.findByText('Sistemde şu an 40 Adet var.')
    await enter(/^Eklenecek miktar \(Adet\)/, '12')
    await click('Stoğa ekle')
    await screen.findByText(/Stokta şimdi 52 Adet var/)
    const sent = calls('post_stock_movement')
    expect(sent).toMatchObject([{ p_type: 'OPENING_BALANCE', p_quantity: '40', p_reason: '' }, { p_type: 'POSITIVE_ADJUSTMENT', p_quantity: '12', p_reason: 'OTHER' }])
    expect(sent[0]!.p_id).not.toBe(sent[1]!.p_id)
  })

  it('asks before stock goes below zero and repeats the same posting with the confirmation', async () => {
    await open(`#/inventory/${IDS.product}`, ({ documents }) => {
      documents.put('stock', stockRow())
      documents.put('inventory_movements', movementRow(1))
      documents.on('post_stock_movement', (input) => {
        const confirmed = input.p_confirmed as string[]
        if (!confirmed.includes('NEGATIVE_STOCK')) throw new CloudError('NEGATIVE_STOCK', 'negative', { products: 'ELD-M' })
        return stockRow({ physical: '-20' })
      })
    })
    await harness.user.click(await screen.findByRole('button', { name: 'Stok ekle / düş' }))
    await harness.user.click(screen.getByRole('combobox', { name: 'Hareket' }))
    // The opening balance exists, so it is not offered a second time.
    expect(screen.queryByRole('option', { name: 'Açılış stoğu' })).not.toBeInTheDocument()
    await harness.user.click(screen.getByRole('option', { name: 'Stoktan düşme' }))
    await enter(/^Miktar \(Adet\)/, '120')
    await click('Kaydet')
    const dialog = await screen.findByRole('dialog', { name: 'Yine de devam edilsin mi?' })
    expect(within(dialog).getByText(/sıfırın altına.*Ürünler: ELD-M/)).toBeInTheDocument()
    await click('Yine de yap', dialog)
    await waitFor(() => expect(calls('post_stock_movement')).toHaveLength(2))
    const [first, second] = calls('post_stock_movement')
    expect(first).toMatchObject({ p_type: 'NEGATIVE_ADJUSTMENT', p_quantity: '120', p_reason: 'CORRECTION', p_confirmed: [] })
    expect(second).toEqual({ ...first, p_confirmed: ['NEGATIVE_STOCK'] })
  })

  it('sends a count with the quantity it was counted against', async () => {
    await open(`#/inventory/${IDS.product}`, ({ documents }) => {
      documents.put('stock', stockRow())
      documents.on('record_stock_count', () => stockRow({ physical: '97.5' }))
    })
    await harness.user.click(await screen.findByRole('button', { name: 'Stok sayımı' }))
    await enter(/^Sayılan miktar/, '97,5')
    expect(screen.getByText('Kaydedilecek fark: −2,5 Adet')).toBeInTheDocument()
    await click('Sayımı kaydet')
    await waitFor(() => expect(calls('record_stock_count')[0]).toMatchObject({ p_counted: '97.5', p_expected_physical: '100' }))
  })

  it('links a movement to its document and offers reversal only for manual entries', async () => {
    await open(`#/inventory/${IDS.product}`, ({ documents }) => {
      documents.put('stock', stockRow())
      documents.put('inventory_movements', movementRow(1))
      documents.put('inventory_movements', movementRow(2, { type: 'CUSTOMER_DISPATCH', direction: 'OUT', quantity: '30', source_kind: 'OUTBOUND_LINE', document_id: IDS.outbound, document_code: 'OUT-2026-0001', party_name: 'Hastane', balance_after: '70' }))
    })
    const dispatch = await screen.findByRole('row', { name: /Müşteriye sevk/ })
    expect(within(dispatch).getByRole('link', { name: 'OUT-2026-0001' })).toHaveAttribute('href', `#/outbound/${IDS.outbound}`)
    expect(within(dispatch).queryByRole('button', { name: 'Geri al' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: /Açılış stoğu/ })).getByRole('button', { name: 'Geri al' })).toBeInTheDocument()
  })
})

describe('purchase orders', () => {
  it('asks what is in a box before it accepts an order in boxes', async () => {
    await open('#/purchases', ({ documents }) => documents.on('create_purchase_order', (input) => documents.put('purchase_orders', orderRow({ id: String(input.p_id), status: 'DRAFT', code: null }))))
    await harness.user.click(await screen.findByRole('button', { name: 'Yeni Sipariş' }))
    await choose('Tedarikçi', 'Tedarikçi 1')
    await click('Kalem ekle')
    await enter('1. kalem: Ürün', 'ELD-M')
    await enter('1. kalem: Miktar', '10')
    await enter('1. kalem: Birim fiyat', '5')
    await enter('1. kalem: Birim', 'BOX')
    await click('Kaydet')
    expect(screen.getByLabelText('1. kalem: 1 birimde kaç Adet?')).toHaveAttribute('aria-invalid', 'true')
    expect(calls('create_purchase_order')).toHaveLength(0)
    await enter('1. kalem: 1 birimde kaç Adet?', '100')
    expect(screen.getByText('Toplam: 50,00 USD')).toBeInTheDocument()
    await click('Kaydet')
    await waitFor(() => expect(calls('create_purchase_order')[0]).toMatchObject({
      p_supplier_id: IDS.supplier, p_currency: 'USD', p_lines: [{ productId: IDS.product, description: 'Eldiven', orderedQuantity: '10', orderedUnit: 'BOX', unitsPerOrderedUnit: '100', unitPrice: '5' }],
    }))
  })

  it('says why no order can be shipped, and leads to the draft that could be', async () => {
    await open('#/inbound', ({ documents }) => {
      documents.put('purchase_orders', orderRow({ shipment_progress: 'FULL' }))
      documents.put('purchase_orders', orderRow({ id: IDS.shipment, code: null, status: 'DRAFT', shipment_progress: 'NONE' }))
    })
    await harness.user.click(await screen.findByRole('button', { name: 'Yeni Gelen Sevkiyat' }))
    expect(await screen.findByText(/tedarikçiye verilmiş bir siparişten açılır/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Tedarikçi 1 · 30.*2026/ })).toHaveAttribute('href', `#/purchases/${IDS.shipment}`)
    expect(screen.getByRole('link', { name: /Müşteri Sevkiyatı’na git/ })).toHaveAttribute('href', '#/outbound')
    expect(document.body).not.toHaveTextContent(/\dT\d\d:/)
    expect(screen.queryByRole('combobox', { name: 'Sipariş' })).toBeNull()
  })

  it('freezes a placed order and ships only what is left of it', async () => {
    await open(`#/purchases/${IDS.order}`, ({ documents }) => {
      documents.put('purchase_orders', orderRow())
      documents.on('create_inbound_shipment', (input) => documents.put('inbound_shipments', inboundRow({ id: String(input.p_id) })))
    })
    await screen.findByRole('heading', { level: 1, name: 'PO-2026-0001' })
    expect(screen.queryByLabelText('1. kalem: Miktar')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Siparişi iptal et' })).not.toBeInTheDocument()
    expect(screen.getByText('400 / 1.000 Adet')).toBeInTheDocument()
    await click('Sevkiyat oluştur')
    await waitFor(() => expect(calls('create_inbound_shipment')[0]).toMatchObject({
      p_lines: [{ purchaseOrderLineId: IDS.orderLine, shippedQuantity: '6', shippedUnit: 'BOX', unitsPerShippedUnit: '100' }],
    }))
  })
})

describe('receiving goods', () => {
  it('sends the counted lines only, and wants a reason when nothing came', async () => {
    await open(`#/inbound/${IDS.shipment}`, ({ documents }) => {
      documents.put('inbound_shipments', inboundRow())
      documents.on('post_warehouse_receipt', () => documents.put('inbound_shipments', inboundRow({ version: 2 })))
    })
    await harness.user.click(await screen.findByRole('button', { name: 'Mal kabul yap' }))
    await click('Stoğa al')
    expect(screen.getByText('En az bir kalem için miktar yazın.')).toBeInTheDocument()
    await enter('Eldiven: Şimdi kabul edilen', '0')
    expect(screen.getByText('Hiç gelmediyse fark nedenini seçin.')).toBeInTheDocument()
    await enter('Eldiven: Şimdi kabul edilen', '3')
    await harness.user.selectOptions(screen.getByLabelText('Eldiven: Fark nedeni'), 'Hasarlı')
    await click('Stoğa al')
    await waitFor(() => expect(calls('post_warehouse_receipt')[0]).toMatchObject({
      p_inbound_shipment_id: IDS.shipment, p_expected_version: 1,
      p_lines: [{ inboundShipmentLineId: IDS.shipmentLine, receivedQuantity: '3', receivedUnit: 'BOX', unitsPerReceivedUnit: '100', discrepancyReason: 'DAMAGE' }],
    }))
  })
})

describe('reservations and dispatch', () => {
  it('prepares a shipment for what is left of a reservation, and hides finished ones', async () => {
    await open('#/reservations', ({ documents }) => {
      documents.put('inventory_reservations', reservationRow({ dispatched_quantity: '10', remaining_quantity: '20', fulfilment_state: 'PARTIALLY_FULFILLED' }))
      documents.put('inventory_reservations', reservationRow({ id: '64000000-0000-4000-8000-000000000002', customer_name: 'Bitmiş müşteri', dispatched_quantity: '30', remaining_quantity: '0', fulfilment_state: 'FULFILLED' }))
      documents.on('create_outbound_shipment', (input) => documents.put('outbound_shipments', outboundRow({ id: String(input.p_id) })))
    })
    await screen.findByText('Hastane')
    expect(screen.queryByText('Bitmiş müşteri')).not.toBeInTheDocument()
    await click('Sevk hazırla')
    await waitFor(() => expect(calls('create_outbound_shipment')[0]).toMatchObject({ p_customer_id: IDS.customer, p_lines: [{ productId: IDS.product, quantity: '20', reservationId: IDS.reservation }] }))
  })

  it('dispatches only what is saved, and drops a reservation when the customer changes', async () => {
    await open(`#/outbound/${IDS.outbound}`, ({ documents }) => {
      documents.put('stock', stockRow())
      documents.put('inventory_reservations', reservationRow())
      documents.put('outbound_shipments', outboundRow())
      documents.on('update_outbound_shipment', () => documents.put('outbound_shipments', outboundRow({ version: 2, customer_id: IDS.otherCustomer, customer_name: 'Klinik' })))
      documents.on('dispatch_outbound_shipment', () => documents.put('outbound_shipments', outboundRow({ version: 3, status: 'DISPATCHED', dispatched_on: '2026-12-30' })))
    })
    await screen.findByLabelText('1. kalem: Rezervasyon')
    await choose('Müşteri', 'Klinik')
    expect(screen.getByRole('button', { name: 'Sevk et' })).toBeDisabled()
    await click('Kaydet')
    await waitFor(() => expect(calls('update_outbound_shipment')[0]).toMatchObject({ p_customer_id: IDS.otherCustomer, p_lines: [{ quantity: '30' }] }))
    expect((calls('update_outbound_shipment')[0]!.p_lines as object[])[0]).not.toHaveProperty('reservationId')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sevk et' })).toBeEnabled())
    await click('Sevk et')
    await click('Sevk et', screen.getByRole('dialog'))
    expect(await screen.findByText('Sevk edildi')).toBeInTheDocument()
    expect(calls('dispatch_outbound_shipment')).toMatchObject([{ p_expected_version: 2, p_confirmed: [] }])
  })

  it('asks about each risk of a dispatch on its own, and a no to the second sends nothing', async () => {
    await open(`#/outbound/${IDS.outbound}`, ({ documents }) => {
      documents.put('stock', stockRow())
      documents.put('outbound_shipments', outboundRow())
      documents.on('dispatch_outbound_shipment', (input) => {
        const confirmed = input.p_confirmed as string[]
        if (!confirmed.includes('NEGATIVE_STOCK')) throw new CloudError('NEGATIVE_STOCK', 'x', { products: 'IGN-21' })
        if (!confirmed.includes('RESERVED_STOCK')) throw new CloudError('RESERVED_STOCK', 'x', { products: 'ELD-M' })
        return documents.put('outbound_shipments', outboundRow({ version: 2, status: 'DISPATCHED', dispatched_on: '2026-12-30' }))
      })
    })
    await click('Sevk et')
    await click('Sevk et', screen.getByRole('dialog'))
    expect(await screen.findByText(/sıfırın altına.*IGN-21/)).toBeInTheDocument()
    await click('Yine de yap')
    expect(await screen.findByText(/ayrılmış stoğu.*ELD-M/)).toBeInTheDocument()
    await click('İptal', screen.getByRole('dialog'))
    expect(calls('dispatch_outbound_shipment').map((call) => call.p_confirmed)).toEqual([[], ['NEGATIVE_STOCK']])
    expect(screen.queryByText('Sevk edildi')).toBeNull()
  })
})
