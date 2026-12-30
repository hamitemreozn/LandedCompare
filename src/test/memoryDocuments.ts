/**
 * The document half of the test double: views as rows, RPCs as handlers.
 *
 * It answers in the wire shape (snake_case columns, camelCase children), so
 * the gateway's real mappers run in every component test. It does not
 * re-implement the server's rules — pgTAP and the HTTP suite test those
 * against PostgreSQL. A screen test that needs a refusal registers one.
 */
import { CloudError } from '../cloud'
import type { DocumentRow } from '../cloud/documents'

type Parameters = Record<string, unknown>
type Handler = (parameters: Parameters, organizationId: string) => DocumentRow

export interface MemoryDocuments {
  rows(view: string, organizationId: string): DocumentRow[]
  /** Adds or replaces one row of a view. */
  put(view: string, row: DocumentRow): DocumentRow
  /** Defines, or overrides, what an RPC does. */
  on(name: string, handler: Handler): void
  call(name: string, organizationId: string, parameters: Parameters): DocumentRow
  /** Every RPC called, in order, for assertions. */
  readonly calls: { readonly name: string; readonly parameters: Parameters }[]
}

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

export function createMemoryDocuments(): MemoryDocuments {
  const views = new Map<string, Map<string, DocumentRow>>()
  const handlers = new Map<string, Handler>()
  const calls: { name: string; parameters: Parameters }[] = []
  let clock = Date.parse('2026-12-30T09:00:00.000Z')
  const now = () => new Date((clock += 1000)).toISOString()

  const view = (name: string) => {
    let rows = views.get(name)
    if (rows === undefined) views.set(name, (rows = new Map()))
    return rows
  }
  const fresh = (id: unknown, organizationId: string): DocumentRow => ({
    id: String(id), organization_id: organizationId, active: true, created_at: now(), updated_at: now(), created_by: USER, updated_by: USER, version: 1,
  })
  const current = (name: string, parameters: Parameters): DocumentRow => {
    const row = view(name).get(String(parameters.p_id))
    if (row === undefined) throw new CloudError('RECORD_NOT_FOUND', 'record not found')
    if (row.version !== parameters.p_expected_version) throw new CloudError('STALE_WRITE', 'stale write')
    return { ...row, version: Number(row.version) + 1, updated_at: now() }
  }
  const text = (value: unknown) => (value === '' || value === undefined ? null : value)

  const documents: MemoryDocuments = {
    calls,
    rows: (name, organizationId) => [...view(name).values()].filter((row) => row.organization_id === organizationId),
    put(name, row) { view(name).set(row.id, row); return row },
    on(name, handler) { handlers.set(name, handler) },
    call(name, organizationId, parameters) {
      calls.push({ name, parameters })
      const handler = handlers.get(name)
      if (handler === undefined) throw new Error(`the test double has no RPC "${name}"`)
      // Through JSON, as the network would: undefined disappears, numbers stay numbers.
      return handler(JSON.parse(JSON.stringify(parameters)) as Parameters, organizationId)
    },
  }

  documents.on('create_project', (input, organizationId) => documents.put('projects', {
    ...fresh(input.p_id, organizationId), name: input.p_name, base_currency: input.p_base_currency, base_minor_unit: null, note: text(input.p_note),
    requirement_count: 0, supplier_count: 0, quote_count: 0, supplier_ids: [], requirements: [], quotes: [], additional_costs: [], exchange_rates: [],
  }))
  documents.on('save_project', (input) => documents.put('projects', {
    ...current('projects', input), name: input.p_name, base_currency: input.p_base_currency, base_minor_unit: input.p_base_minor_unit, note: text(input.p_note),
    requirement_count: (input.p_requirements as unknown[]).length, supplier_count: (input.p_supplier_ids as unknown[]).length, quote_count: (input.p_quotes as unknown[]).length,
    supplier_ids: input.p_supplier_ids, requirements: input.p_requirements, quotes: input.p_quotes, additional_costs: input.p_additional_costs, exchange_rates: input.p_exchange_rates,
  }))
  documents.on('set_project_active', (input) => documents.put('projects', { ...current('projects', input), active: input.p_active }))
  return documents
}
