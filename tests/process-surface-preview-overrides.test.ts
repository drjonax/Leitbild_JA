import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  clearControlInstancePreviewOverrides,
  clearProcessSurfacePreviewOverride,
  compilePlantGraph,
  normalizePenpotDesignSource,
  pressurizedWaterReactorPlantSpec,
  processPlantComponentRegistry,
  resolveProcessSurfaceDefinitionForLibraryWithRevision,
  setProcessSurfacePreviewOverride,
  type NormalizedDesignSurface,
} from '../src/packs/process-plant/index.ts'

const previewPayload = (): NormalizedDesignSurface =>
  normalizePenpotDesignSource(JSON.parse(readFileSync(resolve(
    import.meta.dir,
    '../src/packs/process-plant/surfaces/design-sources/artifacts/ops-library-a/unit-overview.1.0.0.json',
  ), 'utf8')))

describe('process surface preview overrides', () => {
  test('prioritizes preview revision token for matching control instance', () => {
    const graph = compilePlantGraph(pressurizedWaterReactorPlantSpec, processPlantComponentRegistry)
    const payload = {
      ...previewPayload(),
      title: 'Unit Overview (Preview Registry Test)',
    } satisfies NormalizedDesignSurface
    const key = {
      controlInstanceId: 'preview-registry-a',
      systemId: 'unit-1',
      surfaceId: 'unit-overview',
      designLibraryId: 'ops-library-a',
    } as const

    const set = setProcessSurfacePreviewOverride({
      key,
      normalizedSurface: payload,
      idempotencyKey: 'registry-preview',
    })
    if (set.kind !== 'updated') throw new Error('expected preview update result')
    const resolved = resolveProcessSurfaceDefinitionForLibraryWithRevision({
      graph,
      surfaceId: 'unit-overview',
      designLibraryId: 'ops-library-a',
      preview: {
        controlInstanceId: 'preview-registry-a',
        systemId: 'unit-1',
      },
    })
    expect(resolved.definition.title).toBe('Unit Overview (Preview Registry Test)')
    expect(resolved.revisionToken).toBe(set.entry.revisionToken)

    clearProcessSurfacePreviewOverride({ key })
    clearControlInstancePreviewOverrides('preview-registry-a')
  })

  test('isolates preview overrides by control instance', () => {
    const graph = compilePlantGraph(pressurizedWaterReactorPlantSpec, processPlantComponentRegistry)
    const payload = {
      ...previewPayload(),
      title: 'Unit Overview (Preview Instance Isolation)',
    } satisfies NormalizedDesignSurface
    setProcessSurfacePreviewOverride({
      key: {
        controlInstanceId: 'preview-registry-owner',
        systemId: 'unit-1',
        surfaceId: 'unit-overview',
        designLibraryId: 'ops-library-a',
      },
      normalizedSurface: payload,
    })

    const owner = resolveProcessSurfaceDefinitionForLibraryWithRevision({
      graph,
      surfaceId: 'unit-overview',
      designLibraryId: 'ops-library-a',
      preview: {
        controlInstanceId: 'preview-registry-owner',
        systemId: 'unit-1',
      },
    })
    expect(owner.definition.title).toBe('Unit Overview (Preview Instance Isolation)')

    const other = resolveProcessSurfaceDefinitionForLibraryWithRevision({
      graph,
      surfaceId: 'unit-overview',
      designLibraryId: 'ops-library-a',
      preview: {
        controlInstanceId: 'preview-registry-other',
        systemId: 'unit-1',
      },
    })
    expect(other.definition.title).not.toBe('Unit Overview (Preview Instance Isolation)')

    clearControlInstancePreviewOverrides('preview-registry-owner')
    clearControlInstancePreviewOverrides('preview-registry-other')
  })
})
