import { describe, expect, test } from 'bun:test'
import {
  compilePlantGraph,
  listProcessSurfaceDesignLibraries,
  pressurizedWaterReactorPlantSpec,
  processPlantComponentRegistry,
  resolveProcessSurfaceDefinitionForLibrary,
} from '../src/packs/process-plant/index.ts'

describe('process surface penpot determinism', () => {
  test('returns deterministic generated output for same library and graph', () => {
    const graph = compilePlantGraph(pressurizedWaterReactorPlantSpec, processPlantComponentRegistry)
    const first = resolveProcessSurfaceDefinitionForLibrary({
      graph,
      surfaceId: 'unit-overview',
      designLibraryId: 'ops-library-a',
    })
    const second = resolveProcessSurfaceDefinitionForLibrary({
      graph,
      surfaceId: 'unit-overview',
      designLibraryId: 'ops-library-a',
    })
    expect(second).toEqual(first)
  })

  test('exposes reference and generated libraries', () => {
    expect(listProcessSurfaceDesignLibraries()).toEqual(['reference', 'ops-library-a'])
  })
})
