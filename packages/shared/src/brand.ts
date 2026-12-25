/**
 * Branded identifier types shared across the HTTP boundary.
 *
 * Branding keeps ids of different entities from being interchanged in TypeScript while remaining
 * plain strings in JSON and SQLite.
 */

/** A string carrying a compile-time-only brand. */
export type Branded<T extends string, B extends string> = T & { readonly __brand: B }

export type WorkspaceId = Branded<string, 'WorkspaceId'>
export type CollectionId = Branded<string, 'CollectionId'>
export type FolderId = Branded<string, 'FolderId'>
export type RequestId = Branded<string, 'RequestId'>
export type EnvironmentId = Branded<string, 'EnvironmentId'>
export type HistoryId = Branded<string, 'HistoryId'>
export type CookieId = Branded<string, 'CookieId'>

/**
 * Attach a brand to a validated string.
 * @param value - Non-empty identifier received across a boundary.
 * @returns The same string typed with the requested brand.
 */
export function brand<T extends string, B extends string>(value: T): Branded<T, B> {
  return value as Branded<T, B>
}

/**
 * Create a random identifier using the runtime crypto source.
 * @returns A UUID suitable for a new entity.
 */
export function newId(): string {
  return globalThis.crypto.randomUUID()
}
