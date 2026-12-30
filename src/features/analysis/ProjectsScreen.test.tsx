import { afterEach, describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { CloudError } from '../../cloud'
import { setLocale } from '../../i18n'
import { goTo, renderApp, type AppHarness } from '../../test/appHarness'
import { createMemoryCloudGateway, TEST_ORGANIZATION_ID as ORG } from '../../test/memoryCloud'

let harness: AppHarness
afterEach(async () => { await harness?.destroy(); await setLocale('tr') })

const PROJECT = '50000000-0000-4000-8000-000000000001'

/** One product, two suppliers, and a project ready to be filled. */
async function openProject(): Promise<void> {
  const gateway = createMemoryCloudGateway()
  await gateway.catalog.createProduct(ORG, { id: '52000000-0000-4000-8000-000000000001', sku: 'IGN-1', name: 'İğne', stockUnit: 'PIECE' })
  await gateway.catalog.createSupplier(ORG, { id: '51000000-0000-4000-8000-000000000001', displayName: 'Tedarikçi 1' })
  await gateway.catalog.createSupplier(ORG, { id: '51000000-0000-4000-8000-000000000002', displayName: 'Tedarikçi 2' })
  await gateway.projects.create(ORG, { id: PROJECT, name: 'Deneme', baseCurrency: 'USD' })
  harness = await renderApp({ gateway, hash: `#/analysis/${PROJECT}` })
  await screen.findByRole('heading', { level: 1, name: 'Deneme' })
}

async function enter(label: string | RegExp, text: string): Promise<void> {
  const input = screen.getByLabelText(label)
  await harness.user.clear(input)
  await harness.user.type(input, text)
}
const tab = (name: string) => harness.user.click(within(screen.getByRole('group', { name: 'Projenin adımları' })).getByRole('button', { name: new RegExp(`^${name} `) }))
const save = () => harness.user.click(screen.getByRole('button', { name: 'Kaydet' }))

async function addNeedleAndSuppliers(): Promise<void> {
  await harness.user.click(screen.getByRole('button', { name: 'Kalem ekle' }))
  await enter('1. kalem: Ürün', 'IGN-1')
  await enter('1. kalem: İhtiyaç miktarı', '100')
  await tab('Teklifler')
  await harness.user.selectOptions(screen.getByLabelText('Tedarikçi ekle'), 'Tedarikçi 1')
  await harness.user.selectOptions(screen.getByLabelText('Tedarikçi ekle'), 'Tedarikçi 2')
}

describe('projects', () => {
  it('creates a project and opens it', async () => {
    harness = await renderApp()
    await goTo(harness, 'Teklif Analizi', 'Teklif Analizi')
    await harness.user.click(await screen.findByRole('button', { name: 'Yeni Proje' }))
    await harness.user.click(screen.getByRole('button', { name: 'Projeyi oluştur' }))
    expect(screen.getByText('Bu alan zorunludur.')).toBeInTheDocument()
    await enter('Proje adı', 'Eldiven alımı')
    await harness.user.click(screen.getByRole('button', { name: 'Projeyi oluştur' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Eldiven alımı' })).toBeInTheDocument()
    expect(window.location.hash).toMatch(/^#\/analysis\/[0-9a-f-]{36}$/)
  })

  it('links a requirement to its product, compares two quotes and saves them as one aggregate', async () => {
    await openProject()
    await addNeedleAndSuppliers()
    await enter('Tedarikçi 1: İğne birim fiyatı', '0,5')
    await enter('Tedarikçi 2: İğne birim fiyatı', '0,4')
    await tab('Ek maliyet ve kur')
    await harness.user.click(screen.getByRole('button', { name: 'Tedarikçi 2: Satır ekle' }))
    await enter('Tedarikçi 2 · 1. satır: Tutar', '15')
    await tab('Karşılaştırma')

    // 1: 50.00. 2: 40.00 + 15.00 freight = 55.00 — the cheaper price is not the cheaper purchase.
    expect(screen.getByText('Tedarikçi 1 en ucuza geliyor: 50,00 USD.')).toBeInTheDocument()
    expect(screen.getByText('En düşük mal bedeline sahip tedarikçi, en düşük Toplam İthal Maliyetine sahip değil.')).toBeInTheDocument()
    const second = screen.getByRole('row', { name: /Tedarikçi 2/ })
    expect(within(second).getByText('55,00 USD')).toBeInTheDocument()
    expect(within(second).getByText('%10')).toBeInTheDocument()
    await harness.user.click(within(second).getByRole('button', { name: 'Tedarikçi 2: Ayrıntı' }))
    expect(screen.getByText('Maliyet · Navlun')).toBeInTheDocument()

    await save()
    await screen.findByText('Tüm değişiklikler kaydedildi')
    const call = harness.gateway.documents.calls.find((candidate) => candidate.name === 'save_project')!
    expect(call.parameters).toMatchObject({
      p_expected_version: 1,
      p_requirements: [{ productId: '52000000-0000-4000-8000-000000000001', sku: 'IGN-1', requiredQuantity: '100', comparisonUnit: 'PIECE' }],
      p_quotes: [{ currency: 'USD', items: [{ unitPrice: '0.5' }] }, { currency: 'USD', items: [{ unitPrice: '0.4' }] }],
      p_additional_costs: [{ category: 'FREIGHT', fixedAmount: '15', fixedCurrency: 'USD' }],
    })
  })

  it('turns the chosen offer into a draft order carrying the figures it was chosen on', async () => {
    await openProject()
    await addNeedleAndSuppliers()
    await enter('Tedarikçi 1: İğne birim fiyatı', '0,5')
    await tab('Karşılaştırma')
    expect(screen.getByRole('button', { name: 'Tedarikçi 1: Siparişe çevir' })).toBeDisabled()
    await save()
    await screen.findByText('Tüm değişiklikler kaydedildi')
    harness.gateway.documents.on('create_purchase_order', () => { throw new CloudError('SERVER_UNAVAILABLE', 'stop here') })
    await harness.user.click(screen.getByRole('button', { name: 'Tedarikçi 1: Siparişe çevir' }))
    await waitFor(() => expect(harness.gateway.documents.calls.find((call) => call.name === 'create_purchase_order')?.parameters).toMatchObject({
      p_supplier_id: '51000000-0000-4000-8000-000000000001', p_currency: 'USD',
      p_lines: [{ productId: '52000000-0000-4000-8000-000000000001', description: 'İğne', orderedQuantity: '100', orderedUnit: 'PIECE', unitPrice: '0.5', sourceRequirementId: expect.any(String), sourceQuoteItemId: expect.any(String) }],
      p_analysis_ref: { projectId: PROJECT, projectName: 'Deneme', baseCurrency: 'USD', settledLandedTotal: '50', comparedSupplierCount: 1 },
    }))
  })

  it('says so when every supplier has a quote, and adds a new one without leaving the project', async () => {
    await openProject()
    await addNeedleAndSuppliers()
    await enter('Tedarikçi 1: İğne birim fiyatı', '0,5')
    expect(screen.queryByLabelText('Tedarikçi ekle')).not.toBeInTheDocument()
    expect(screen.getByText(/Kayıtlı bütün tedarikçileriniz bu projede/)).toBeInTheDocument()

    await harness.user.click(screen.getByRole('button', { name: 'Yeni tedarikçi' }))
    await enter(/^Teklif veren firmanın adı/, 'tedarikçi 2')
    await harness.user.click(screen.getByRole('button', { name: 'Ekle' }))
    expect(screen.getByText(/Bu tedarikçi zaten projede/)).toBeInTheDocument()
    await enter(/^Teklif veren firmanın adı/, 'Üçüncü Firma')
    await harness.user.click(screen.getByRole('button', { name: 'Ekle' }))
    await screen.findByLabelText('Üçüncü Firma: İğne birim fiyatı')
    await enter('Üçüncü Firma: İğne birim fiyatı', '0,3')
    // What was typed before is still there.
    expect(screen.getByLabelText('Tedarikçi 1: İğne birim fiyatı')).toHaveValue('0,5')
    expect((await harness.gateway.catalog.listSuppliers(ORG)).filter((supplier) => supplier.displayName === 'Üçüncü Firma')).toHaveLength(1)
  })

  it('says which supplier is incomplete and what is missing', async () => {
    await openProject()
    await addNeedleAndSuppliers()
    await enter('Tedarikçi 1: İğne birim fiyatı', '1')
    await tab('Karşılaştırma')
    expect(within(screen.getByRole('row', { name: /Tedarikçi 2/ })).getByText('Eksik teklif')).toBeInTheDocument()
    expect(screen.getByText('Karşılaştırılabilen tek tedarikçi Tedarikçi 1: 100,00 USD.')).toBeInTheDocument()
  })

  it('asks for a missing exchange rate and explains the supplier it blocks', async () => {
    await openProject()
    await addNeedleAndSuppliers()
    await harness.user.selectOptions(screen.getByLabelText('Tedarikçi 1: Teklif para birimi'), 'EUR')
    await enter('Tedarikçi 1: İğne birim fiyatı', '1')
    await tab('Karşılaştırma')
    expect(screen.getByText('Bu teklifin para birimi için kur girilmemiş.')).toBeInTheDocument()
    await tab('Ek maliyet ve kur')
    await enter('1 EUR kaç USD?', '1,1')
    await tab('Karşılaştırma')
    expect(within(screen.getByRole('row', { name: /Tedarikçi 1/ })).getAllByText('110,00 USD').length).toBeGreaterThan(0)
  })

  it('takes a refused save to the section with the problem and sends nothing', async () => {
    await openProject()
    await harness.user.click(screen.getByRole('button', { name: 'Kalem ekle' }))
    await tab('Karşılaştırma')
    await save()
    expect(screen.getByText('Kaydetmek için işaretli 3 alanı düzeltin.')).toBeInTheDocument()
    expect(screen.getByLabelText('1. kalem: Ürün')).toHaveAttribute('aria-invalid', 'true')
    expect(harness.gateway.documents.calls.some((call) => call.name === 'save_project')).toBe(false)
  })

  it('keeps what was typed when someone else saved first, and offers the stored copy', async () => {
    await openProject()
    await enter('Proje adı', 'Benim adım')
    await harness.gateway.projects.save(ORG, PROJECT, 1, { name: 'Başkasının adı', baseCurrency: 'USD', requirements: [], supplierIds: [], quotes: [], additionalCosts: [], exchangeRates: [] })
    await save()
    expect(await screen.findByText(/STALE_WRITE/)).toBeInTheDocument()
    expect(screen.getByLabelText('Proje adı')).toHaveValue('Benim adım')
    await harness.user.click(screen.getByRole('button', { name: 'Kaydı Yeniden Yükle' }))
    await waitFor(() => expect(screen.getByLabelText('Proje adı')).toHaveValue('Başkasının adı'))
  })

  it('asks before an unsaved form is left through the menu', async () => {
    await openProject()
    await enter('Proje adı', 'Yarım')
    await harness.user.click(screen.getByRole('link', { name: 'Ürünler' }))
    expect(screen.getByRole('dialog', { name: 'Kaydetmeden çıkılsın mı?' })).toBeInTheDocument()
    await harness.user.click(screen.getByRole('button', { name: 'İptal' }))
    expect(screen.getByLabelText('Proje adı')).toHaveValue('Yarım')
    await harness.user.click(screen.getByRole('link', { name: 'Ürünler' }))
    await harness.user.click(screen.getByRole('button', { name: 'Kaydetmeden çık' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Ürünler' })).toBeInTheDocument()
  })

  it('shows a failed read with a way to try again', async () => {
    await openProject()
    harness.gateway.documents.on('save_project', () => { throw new CloudError('ORGANIZATION_LOCKED', 'locked') })
    await enter('Proje adı', 'X')
    await save()
    expect(await screen.findByText(/ORGANIZATION_LOCKED/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeEnabled()
  })
})
