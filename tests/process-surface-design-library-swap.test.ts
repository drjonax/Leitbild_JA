import { describe, expect, test } from 'bun:test'
import {
  compilePlantGraph,
  compileProcessSurface,
  pressurizedWaterReactorPlantSpec,
  processPlantComponentRegistry,
  resolveProcessSurfaceDefinitionForLibrary,
} from '../src/packs/process-plant/index.ts'

const setFor = (values: ReadonlyArray<string>): ReadonlySet<string> => new Set(values)

describe('process surface design library swap', () => {
  test('preserves semantic identity while allowing different geometry', () => {
    const graph = compilePlantGraph(pressurizedWaterReactorPlantSpec, processPlantComponentRegistry)
    const referenceDefinition = resolveProcessSurfaceDefinitionForLibrary({
      graph,
      surfaceId: 'unit-overview',
      designLibraryId: 'reference',
    })
    const alternateDefinition = resolveProcessSurfaceDefinitionForLibrary({
      graph,
      surfaceId: 'unit-overview',
      designLibraryId: 'ops-library-a',
    })
    const reference = compileProcessSurface({ definition: referenceDefinition, graph })
    const alternate = compileProcessSurface({ definition: alternateDefinition, graph })
    expect(setFor(reference.bindingPaths)).toEqual(setFor(alternate.bindingPaths))
    expect(setFor(reference.widgets.map(widget => widget.id))).toEqual(setFor(alternate.widgets.map(widget => widget.id)))
    expect(setFor(reference.paths.map(path => path.id))).toEqual(setFor(alternate.paths.map(path => path.id)))
    const referenceWidget = reference.widgets.find(widget => widget.id === 'reactor-vessel')
    const alternateWidget = alternate.widgets.find(widget => widget.id === 'reactor-vessel')
    expect(referenceWidget).toBeDefined()
    expect(alternateWidget).toBeDefined()
    expect(typeof alternateWidget?.geometry.x).toBe('number')
  })
})
