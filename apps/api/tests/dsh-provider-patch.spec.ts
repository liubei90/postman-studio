import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadConfig } from '../src/config.js'
import { materializeDshProviderPatch, renderDshProviderPatch } from '../src/services/dsh-provider-patch.js'

const tempDirs: string[] = []

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'postman-dsh-patch-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('DSH provider patch mirroring', () => {
  it('renders only provider rows, preserves js expressions, and writes a private patch file', () => {
    const home = makeDir()
    const profileDir = join(home, 'profiles', 'web')
    mkdirSync(profileDir, { recursive: true })
    writeFileSync(join(profileDir, 'cordis.patch.yml'), [
      '- id: web-runtime',
      '  config:',
      '    openBrowser: false',
      '- id: llm-deepseek',
      '  name: "@deepseek-ai/dsh-llm-deepseek-api-key"',
      '  config:',
      '    baseURL: !!js process.env.DEEPSEEK_BASE_URL',
      '    apiKeyEnv: DEEPSEEK_API_KEY',
      '- id: llm-pi-ai',
      '  config:',
      '    providers:',
      '      opencode-go:',
      '        apiKeyEnv: OPENCODE_GO_API_KEY',
      '      ds-key:',
      '        displayName: ds key',
      '        apiKeyEnv: DS_KEY',
      '- insert:',
      '    - id: mcp-retrodiffusion',
      '      name: "@deepseek-ai/dsh-mcp-client"',
      '    - id: custom-llm',
      '      name: "@vendor/dsh-llm-custom"',
      '      config:',
      '        displayName: custom',
      '- id: permission',
      '  config: {}',
    ].join('\n'))
    const rendered = renderDshProviderPatch(home, 'web')
    expect(rendered).not.toBeNull()
    expect(rendered?.providerRows).toBe(3)
    expect(rendered?.sourceProfile).toBe('web')
    expect(rendered?.content).toContain('llm-deepseek')
    expect(rendered?.content).toContain('llm-pi-ai')
    expect(rendered?.content).toContain('opencode-go')
    expect(rendered?.content).toContain('ds-key')
    expect(rendered?.content).toContain('@vendor/dsh-llm-custom')
    expect(rendered?.content).toContain('!!js process.env.DEEPSEEK_BASE_URL')
    expect(rendered?.content).not.toContain('web-runtime')
    expect(rendered?.content).not.toContain('mcp-retrodiffusion')
    expect(rendered?.content).not.toContain('permission')

    const materialized = materializeDshProviderPatch(rendered?.content ?? '')
    expect(existsSync(materialized.path)).toBe(true)
    expect(statSync(materialized.path).mode & 0o777).toBe(0o600)
    materialized.cleanup()
    expect(existsSync(dirname(materialized.path))).toBe(false)
    materialized.cleanup()
  })

  it('returns null for acp, missing, or provider-free profiles', () => {
    const home = makeDir()
    mkdirSync(join(home, 'profiles', 'web'), { recursive: true })
    writeFileSync(join(home, 'profiles', 'web', 'cordis.patch.yml'), '- id: permission\n  config: {}\n')
    expect(renderDshProviderPatch(home, null)).toBeNull()
    expect(renderDshProviderPatch(home, 'acp')).toBeNull()
    expect(renderDshProviderPatch(home, 'missing')).toBeNull()
    expect(renderDshProviderPatch(home, 'web')).toBeNull()
  })

  it('enables mirroring only for DSH CLI args and a configured source profile', () => {
    const dir = makeDir()
    const base = {
      POSTMAN_STUDIO_DATA_DIR: dir,
      POSTMAN_STUDIO_STATIC_DIR: join(dir, 'web'),
      POSTMAN_STUDIO_ACP_COMMAND: 'node',
      DSH_HOME: join(dir, 'dsh-home'),
    }
    const custom = loadConfig({
      ...base,
      POSTMAN_STUDIO_ACP_ARGS: JSON.stringify(['/tmp/mock-acp.mjs', 'http://127.0.0.1:1/echo']),
    })
    expect(custom.acpUseDshProviderPatch).toBe(false)
    expect(custom.acpSourceProfile).toBe('web')
    expect(custom.dshHome).toBe(join(dir, 'dsh-home'))

    const dsh = loadConfig({
      ...base,
      POSTMAN_STUDIO_ACP_ARGS: JSON.stringify(['--profile', 'acp']),
      POSTMAN_STUDIO_ACP_SOURCE_PROFILE: 'web',
    })
    expect(dsh.acpUseDshProviderPatch).toBe(true)
    expect(dsh.acpSourceProfile).toBe('web')

    const disabled = loadConfig({
      ...base,
      POSTMAN_STUDIO_ACP_ARGS: JSON.stringify(['--profile', 'acp']),
      POSTMAN_STUDIO_ACP_SOURCE_PROFILE: 'none',
    })
    expect(disabled.acpSourceProfile).toBeNull()
    expect(disabled.acpUseDshProviderPatch).toBe(false)
  })
})
