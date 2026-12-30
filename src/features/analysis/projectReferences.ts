import { useCallback, useEffect, useState } from 'react'
import { useAppRuntime } from '../../app/runtime'
import type { ProductRecord, SupplierRecord } from '../../cloud'

export interface ProjectReferences {
  readonly products: readonly ProductRecord[]
  readonly suppliers: readonly SupplierRecord[]
}

/** The master data a project refers to, read once per opened project. */
export function useProjectReferences(): { references?: ProjectReferences; failure?: unknown; reload: () => void; addSupplier: (supplier: SupplierRecord) => void } {
  const { gateway, organization } = useAppRuntime()
  const [references, setReferences] = useState<ProjectReferences>()
  const [failure, setFailure] = useState<unknown>()
  const reload = useCallback(() => {
    Promise.all([gateway.catalog.listProducts(organization.id), gateway.catalog.listSuppliers(organization.id)]).then(
      ([products, suppliers]) => { setReferences({ products, suppliers }); setFailure(undefined) },
      setFailure,
    )
  }, [gateway, organization.id])
  useEffect(reload, [reload])
  const addSupplier = useCallback((supplier: SupplierRecord) => setReferences((current) => current && { ...current, suppliers: [...current.suppliers, supplier] }), [])
  return { references, failure, reload, addSupplier }
}
