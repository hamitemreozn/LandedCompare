/** What teaches the application: the search, the help beside each screen, and the addresses that open a form. */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { ROUTE_IDS } from '../../app/routes'
import { guideEn, guideTr } from '../../i18n/resources/guide'
import i18n from '../../i18n'
import { goTo, renderApp, type AppHarness } from '../../test/appHarness'
import { createMemoryCloudGateway, TEST_ORGANIZATION_ID as ORG } from '../../test/memoryCloud'
import { inboundRow, orderRow, outboundRow } from '../../test/operationRows'
import { CREATE_ENTRIES } from './finderEntries'

let harness: AppHarness
afterEach(() => harness?.destroy())

async function withRecords() {
  const gateway = createMemoryCloudGateway()
  await gateway.catalog.createProduct(ORG, { id: '52000000-0000-4000-8000-000000000001', sku: 'ELD-M', name: 'Nitril eldiven', stockUnit: 'PIECE' })
  gateway.documents.put('purchase_orders', orderRow())
  gateway.documents.put('inbound_shipments', inboundRow())
  gateway.documents.put('outbound_shipments', outboundRow())
  return gateway
}
const openFinder = async () => {
  await harness.user.click(screen.getByRole('button', { name: /^Her şeyi ara/ }))
  return within(screen.getByRole('dialog', { name: 'Ara ve git' }))
}

describe('the search', () => {
  it('opens from the keyboard, takes the focus, and gives it back', async () => {
    harness = await renderApp()
    const opener = screen.getByRole('button', { name: /^Her şeyi ara/ })
    opener.focus()
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
    expect(await screen.findByRole('combobox', { name: 'Ara ve git' })).toHaveFocus()
    await harness.user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('finds a document by part of its number and opens it with Enter', async () => {
    harness = await renderApp({ gateway: await withRecords() })
    const finder = await openFinder()
    await harness.user.keyboard('shp 0001')
    expect(await finder.findByRole('option', { name: /SHP-2026-0001/ })).toHaveAttribute('aria-selected', 'true')
    await harness.user.keyboard('{Enter}')
    await waitFor(() => expect(window.location.hash).toBe('#/inbound/62000000-0000-4000-8000-000000000001'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('finds a product by its name, whatever the case of its Turkish letters', async () => {
    harness = await renderApp({ gateway: await withRecords() })
    const finder = await openFinder()
    await harness.user.keyboard('NİTRİL')
    expect(await finder.findByRole('option', { name: /Nitril eldiven/ })).toBeInTheDocument()
  })

  it('starts something new', async () => {
    harness = await renderApp()
    const finder = await openFinder()
    await harness.user.keyboard('yeni sipariş')
    await harness.user.click(finder.getByRole('option', { name: 'Yeni Sipariş' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Yeni Sipariş' })).toBeInTheDocument()
  })

  it('says so when nothing matches', async () => {
    harness = await renderApp()
    const finder = await openFinder()
    await harness.user.keyboard('zzzz')
    expect(finder.getByText('“zzzz” için sonuç yok. Daha kısa bir kelime deneyin.')).toBeInTheDocument()
    await harness.user.keyboard('{Enter}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('does not throw away a half-filled form on the way', async () => {
    harness = await renderApp({ hash: '#/purchases/new' })
    await harness.user.type(await screen.findByLabelText('Referans no'), 'PRF-1')
    await openFinder()
    await harness.user.keyboard('ürünler{Enter}')
    expect(await screen.findByRole('dialog', { name: 'Kaydetmeden çıkılsın mı?' })).toBeInTheDocument()
    expect(window.location.hash).toBe('#/purchases/new')
  })

  it.each([['products', 'Ürün Adı'], ['suppliers', 'Tedarikçi Adı'], ['customers', 'Müşteri Adı'], ['customer-statuses', 'Durum Kodu'], ['analysis', 'Proje adı'], ['reservations', 'Referans no']])(
    'asks before the menu or the way back drops what was typed into #/%s/new, and "cancel" does not', async (route, field) => {
      harness = await renderApp({ hash: `#/${route}/new` })
      await harness.user.type(await screen.findByLabelText(field), 'abc')
      await harness.user.click(screen.getByRole('link', { name: /dön$/ }))
      await harness.user.click(within(screen.getByRole('dialog', { name: 'Kaydetmeden çıkılsın mı?' })).getByRole('button', { name: 'İptal' }))
      expect(screen.getByLabelText(field)).toHaveValue('abc')
      await harness.user.click(screen.getByRole('button', { name: 'İptal' }))
      await waitFor(() => expect(window.location.hash).toBe(`#/${route}`))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    },
  )

  it('has its own words for every command, in both languages', () => {
    for (const lng of ['tr', 'en']) {
      const names = CREATE_ENTRIES.map((entry) => { expect(i18n.exists(entry.labelKey!, { lng }), `${lng} ${entry.labelKey}`).toBe(true); return i18n.t(entry.labelKey!, { lng }) })
      // An incoming and an outgoing shipment once had the same name, and people opened the wrong one.
      expect(new Set(names).size).toBe(names.length)
    }
  })
})

describe('the help beside the screen', () => {
  it('explains the open screen and follows along to the next one', async () => {
    harness = await renderApp()
    await harness.user.click(screen.getByRole('button', { name: 'Yardım: Genel Bakış' }))
    expect(screen.getByRole('complementary', { name: 'Genel Bakış' })).toHaveTextContent(guideTr.help.screens.dashboard.what)
    await goTo(harness, 'Stok', 'Stok')
    expect(screen.getByRole('complementary', { name: 'Stok' })).toHaveTextContent(guideTr.help.screens.inventory.what)
    await harness.user.keyboard('{Escape}')
    expect(screen.queryByRole('complementary', { name: 'Stok' })).not.toBeInTheDocument()
  })

  it.each(ROUTE_IDS)('has a purpose, steps and terms for %s in both languages', (route) => {
    for (const guide of [guideTr, guideEn]) {
      const help = guide.help.screens[route]
      expect(help.what.length).toBeGreaterThan(20)
      expect(Object.values(help.steps).length).toBeGreaterThanOrEqual(2)
      expect(Object.values(help.terms).length).toBeGreaterThanOrEqual(1)
    }
  })
})

describe('forms have addresses of their own', () => {
  it.each([
    ['analysis', 'Yeni Proje'], ['purchases', 'Yeni Sipariş'], ['inbound', 'Yeni Gelen Sevkiyat'], ['outbound', 'Yeni Müşteri Sevkiyatı'], ['reservations', 'Yeni Rezervasyon'],
    ['products', 'Yeni Ürün'], ['suppliers', 'Yeni Tedarikçi'], ['customers', 'Yeni Müşteri'], ['customer-statuses', 'Yeni Müşteri Durumu'],
  ])('#/%s/new opens "%s", with a way back', async (route, title) => {
    harness = await renderApp({ hash: `#/${route}/new` })
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    await harness.user.click(screen.getByRole('link', { name: /dön$/ }))
    await waitFor(() => expect(window.location.hash).toBe(`#/${route}`))
  })

  it('says so when an address names a record that is not there', async () => {
    harness = await renderApp({ hash: '#/products/52000000-0000-4000-8000-00000000dead' })
    expect(await screen.findByText('Kayıt bulunamadı')).toBeInTheDocument()
  })
})

describe('a row of a list', () => {
  const list = async () => {
    harness = await renderApp({ gateway: await withRecords(), hash: '#/purchases' })
    return (await screen.findByRole('link', { name: 'PO-2026-0001' })).closest('tr')!
  }

  it('opens its record wherever it is clicked', async () => {
    await harness.user.click(within(await list()).getByText('Tedarikçi 1'))
    await waitFor(() => expect(window.location.hash).toBe('#/purchases/60000000-0000-4000-8000-000000000001'))
  })

  it('lets a new-tab click through to the link', async () => {
    const row = await list()
    const seen: boolean[] = []
    row.querySelector('a')!.addEventListener('click', (event) => { seen.push(event.metaKey); event.preventDefault() })
    fireEvent.click(within(row).getByText('Tedarikçi 1'), { metaKey: true })
    expect(seen).toEqual([true])
  })

  it('leaves the buttons in it alone', async () => {
    harness = await renderApp({ gateway: await withRecords(), hash: '#/products' })
    const row = (await screen.findByRole('link', { name: 'Nitril eldiven' })).closest('tr')!
    await harness.user.click(within(row).getByRole('button', { name: 'Pasife Al' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(window.location.hash).toBe('#/products')
  })

  it('never stretches a link over its surroundings', () => {
    // In Safari a table row does not contain it: the last row then covers the menu.
    const css = readFileSync('src/ui/components.css', 'utf8')
    for (const [rule] of css.matchAll(/[^{}]*table[^{}]*\{[^}]*\}/g)) expect(rule).not.toMatch(/position:\s*absolute/)
  })
})
