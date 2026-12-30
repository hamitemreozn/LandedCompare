import type { ProductRecord } from '../../cloud'

export const productLabel = (product: Pick<ProductRecord, 'sku' | 'name'>): string => `${product.sku} — ${product.name}`
