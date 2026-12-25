/**
 * Minimal method-and-path router with typed path parameters.
 */

/** Handler invoked for a matched route. */
export type RouteHandler = (params: Record<string, string>, request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse) => Promise<void> | void

/** A compiled route entry. */
interface RouteEntry {
  method: string
  pattern: string
  segments: string[]
  handler: RouteHandler
}

/** Match result for an incoming request. */
export interface RouteMatch {
  handler: RouteHandler
  params: Record<string, string>
}

/** Result of attempting to match a path. */
export interface MatchOutcome {
  match: RouteMatch | null
  pathExists: boolean
}

/** Simple exact/parameterized router. */
export class Router {
  readonly #routes: RouteEntry[] = []

  /**
   * Register a route pattern such as `/api/requests/:id`.
   * @param method - HTTP method.
   * @param pattern - Path pattern.
   * @param handler - Route handler.
   */
  add(method: string, pattern: string, handler: RouteHandler): void {
    this.#routes.push({
      method: method.toUpperCase(),
      pattern,
      segments: pattern.split('/').filter(segment => segment !== ''),
      handler,
    })
  }

  /**
   * Find a handler for a method and pathname.
   * @param method - Request method.
   * @param pathname - Path without query string.
   * @returns Match or whether the path exists for another method.
   */
  match(method: string, pathname: string): MatchOutcome {
    const wanted = pathname.split('/').filter(segment => segment !== '')
    let pathExists = false
    for (const route of this.#routes) {
      if (route.segments.length !== wanted.length) continue
      const params: Record<string, string> = {}
      let matched = true
      for (let index = 0; index < route.segments.length; index += 1) {
        const pattern = route.segments[index] ?? ''
        const actual = wanted[index] ?? ''
        if (pattern.startsWith(':')) {
          if (actual === '') {
            matched = false
            break
          }
          try {
            params[pattern.slice(1)] = decodeURIComponent(actual)
          }
          catch (_badEncoding) {
            matched = false
            break
          }
          continue
        }
        if (pattern !== actual) {
          matched = false
          break
        }
      }
      if (!matched) continue
      pathExists = true
      if (route.method === method.toUpperCase()) return { match: { handler: route.handler, params }, pathExists: true }
    }
    return { match: null, pathExists }
  }
}
