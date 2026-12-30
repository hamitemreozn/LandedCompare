/**
 * Procurement-analysis documents (Phases 13–15).
 *
 * A project is one aggregate: read as one row, written by one RPC. Decimals
 * are exact text in both directions.
 */
import type { AllocationMethod } from '../calculation/Allocation'
import type { CostCategory, CostKind, PercentageBase } from '../calculation/AdditionalCost'
import { documentFromRow, type DocumentClient } from './documents'
import type { CloudRecord } from './gateway'

export interface ProjectSummary extends CloudRecord {
  readonly name: string
  readonly baseCurrency: string
  /** Settlement digits, only for a base currency the engine has no built-in for. */
  readonly baseMinorUnit?: number
  readonly note?: string
  readonly requirementCount: number
  readonly supplierCount: number
  readonly quoteCount: number
}

export interface ProjectRequirement {
  readonly id: string
  readonly productName: string
  readonly sku?: string
  readonly productId?: string
  readonly requiredQuantity: string
  readonly comparisonUnit: string
}

export interface ProjectQuoteItem {
  readonly id: string
  readonly requirementId: string
  readonly unitPrice: string
  readonly quotedUnit: string
  readonly unitsPerQuotedUnit?: string
  readonly moq?: string
}

export interface ProjectQuote {
  readonly id: string
  readonly supplierId: string
  readonly currency: string
  readonly quoteDate?: string
  readonly incoterm?: string
  readonly paymentTerms?: string
  readonly leadTime?: string
  readonly warranty?: string
  readonly notes?: string
  readonly items: readonly ProjectQuoteItem[]
}

export interface ProjectCost {
  readonly id: string
  readonly supplierId: string
  readonly kind: CostKind
  readonly category: CostCategory
  readonly label?: string
  readonly fixedAmount?: string
  readonly fixedCurrency?: string
  readonly percentageRate?: string
  readonly percentageBase?: PercentageBase
  readonly includeInComparison: boolean
  readonly alreadyIncludedInQuote: boolean
  readonly allocationMethod: AllocationMethod
}

export interface ProjectRate {
  readonly fromCurrency: string
  readonly rate: string
}

/** Everything a user enters in a project — what one save replaces. */
export interface ProjectContent {
  readonly name: string
  readonly baseCurrency: string
  readonly baseMinorUnit?: number
  readonly note?: string
  readonly requirements: readonly ProjectRequirement[]
  readonly supplierIds: readonly string[]
  readonly quotes: readonly ProjectQuote[]
  readonly additionalCosts: readonly ProjectCost[]
  readonly exchangeRates: readonly ProjectRate[]
}

export type ProjectDocument = ProjectSummary & ProjectContent

export interface ProjectGateway {
  list(organizationId: string): Promise<readonly ProjectSummary[]>
  read(organizationId: string, id: string): Promise<ProjectDocument>
  create(organizationId: string, input: { id: string; name: string; baseCurrency: string; note?: string }): Promise<ProjectDocument>
  save(organizationId: string, id: string, expectedVersion: number, content: ProjectContent): Promise<ProjectDocument>
  setActive(organizationId: string, id: string, expectedVersion: number, active: boolean): Promise<ProjectDocument>
}

const SUMMARY_COLUMNS =
  'id,organization_id,active,created_at,updated_at,created_by,updated_by,version,name,base_currency,base_minor_unit,note,requirement_count,supplier_count,quote_count'

export function createProjectGateway(client: DocumentClient): ProjectGateway {
  return {
    async list(organizationId) {
      return (await client.list('projects', SUMMARY_COLUMNS, organizationId)).map((row) => documentFromRow<ProjectSummary>(row))
    },
    async read(organizationId, id) {
      return documentFromRow(await client.read('projects', organizationId, id))
    },
    async create(organizationId, input) {
      return documentFromRow(await client.write('create_project', organizationId, {
        p_id: input.id, p_organization_id: organizationId, p_name: input.name, p_base_currency: input.baseCurrency, p_note: input.note ?? '',
      }))
    },
    async save(organizationId, id, expectedVersion, content) {
      return documentFromRow(await client.write('save_project', organizationId, {
        p_id: id, p_organization_id: organizationId, p_expected_version: expectedVersion,
        p_name: content.name, p_base_currency: content.baseCurrency, p_base_minor_unit: content.baseMinorUnit ?? null,
        p_note: content.note ?? '', p_requirements: content.requirements, p_supplier_ids: content.supplierIds,
        p_quotes: content.quotes, p_additional_costs: content.additionalCosts, p_exchange_rates: content.exchangeRates,
      }))
    },
    async setActive(organizationId, id, expectedVersion, active) {
      return documentFromRow(await client.write('set_project_active', organizationId, {
        p_id: id, p_organization_id: organizationId, p_expected_version: expectedVersion, p_active: active,
      }))
    },
  }
}
