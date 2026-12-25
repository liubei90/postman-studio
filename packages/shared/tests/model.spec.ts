import { describe, expect, it } from 'vitest'
import { defaultUiState, workspaceUiStateSchema } from '../src/index.js'

describe('workspace UI state schema', () => {
  it('defaults sidebarCollapsed to false for state written before the field existed', () => {
    const parsed = workspaceUiStateSchema.parse({
      activeEnvironmentId: null,
      activeTabId: null,
      tabs: [],
      sidebarWidth: 320,
      responseSplit: 50,
      responseLayout: 'vertical',
      sidebarView: 'collections',
    })
    expect(parsed.sidebarCollapsed).toBe(false)
    expect(defaultUiState().sidebarCollapsed).toBe(false)
  })

  it('round-trips a collapsed sidebar state', () => {
    const state = { ...defaultUiState(), sidebarCollapsed: true }
    expect(workspaceUiStateSchema.parse(state).sidebarCollapsed).toBe(true)
  })
})
