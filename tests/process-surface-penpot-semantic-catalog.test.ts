import { describe, expect, test } from 'bun:test'
import {
  buildSimulationSemanticCatalog,
  compilePlantGraph,
  pressurizedWaterReactorPlantSpec,
  processPlantComponentRegistry,
} from '../src/packs/process-plant/index.ts'

describe('process surface penpot semantic catalog', () => {
  test('collects simulation ids and variable paths from active graph', () => {
    const graph = compilePlantGraph(pressurizedWaterReactorPlantSpec, processPlantComponentRegistry)
    const catalog = buildSimulationSemanticCatalog(graph)
    expect(catalog.componentIds.has('core')).toBe(true)
    expect(catalog.connectionIds.has('rcs-hot-leg-a')).toBe(true)
    expect(catalog.variablePaths.has('core.totalThermalPowerMw')).toBe(true)
    expect(catalog.allowedRegions.has('primary')).toBe(true)
  })
})
