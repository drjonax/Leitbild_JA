import { describe, expect, test } from 'bun:test'
import { registerDisplayRenderer, resolveDisplayRenderer } from '../src/ui/displays/display-renderer-registry.ts'

describe('ui pack display host registry', () => {
  test('resolves registered renderer by pack, kind, and design library', () => {
    registerDisplayRenderer({
      packId: 'process-plant',
      displayKind: 'surface',
      designLibraryId: 'reference',
      load: async () => (await import('../src/ui/process-surface/ProcessSurfaceRenderer.svelte')).default,
    })
    const resolved = resolveDisplayRenderer({
      packId: 'process-plant',
      displayKind: 'surface',
      designLibraryId: 'reference',
    })
    expect(resolved).not.toBeNull()
  })

  test('returns null for missing renderer registration', () => {
    const resolved = resolveDisplayRenderer({
      packId: 'weather',
      displayKind: 'surface',
      designLibraryId: 'reference',
    })
    expect(resolved).toBeNull()
  })
})
