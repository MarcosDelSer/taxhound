import type { AnyConnector } from './types'
import { SantanderConnector } from './santander'
import { GenericProviderConnector } from './providers/generic'

/**
 * Connector registry. To contribute a new provider, implement
 * InvoiceConnector (or BankConnector) and add it here — or, for simple
 * sites, ship a JSON template for the generic declarative connector
 * (see providers/templates/).
 */
const connectors: AnyConnector[] = [new SantanderConnector(), new GenericProviderConnector()]

export function getConnector(key: string): AnyConnector {
  const found = connectors.find((c) => c.key === key)
  if (!found) throw new Error(`Unknown connector: ${key}`)
  return found
}

export function listConnectors(): AnyConnector[] {
  return [...connectors]
}
