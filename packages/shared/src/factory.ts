/**
 * Factory helpers that produce validated defaults for new domain objects.
 */

import { appSettingsSchema, keyValueRowSchema, requestDefinitionSchema, variableRowSchema, type AppSettings, type KeyValueRow, type RequestDefinition, type VariableRow } from './model.js'

/**
 * Create one empty key/value row.
 * @returns A row with a fresh id and enabled=true.
 */
export function createKeyValueRow(): KeyValueRow {
  return keyValueRowSchema.parse({})
}

/**
 * Create one empty variable row.
 * @returns A variable row with a fresh id and default type.
 */
export function createVariableRow(): VariableRow {
  return variableRowSchema.parse({})
}

/**
 * Create an editable request definition with all defaults filled.
 * @param name - Display name of the request.
 * @returns A fresh GET request definition.
 */
export function createEmptyRequest(name = 'Untitled Request'): RequestDefinition {
  return requestDefinitionSchema.parse({ name })
}

/**
 * Create the default host settings.
 * @returns Settings with all application defaults applied.
 */
export function createDefaultSettings(): AppSettings {
  return appSettingsSchema.parse({})
}
