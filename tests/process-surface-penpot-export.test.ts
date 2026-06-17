import { describe, expect, test } from 'bun:test'
import {
  buildNormalizedSurfaceFromDocument,
  compilePlantGraph,
  generateProcessSurfaceFromPenpotSource,
  normalizePenpotDesignSource,
  pressurizedWaterReactorPlantSpec,
  processPlantComponentRegistry,
  type SurfaceTemplateCatalog,
} from '../src/packs/process-plant/index.ts'
import type { PenpotDesignDocument } from '../src/packs/process-plant/surfaces/penpot/penpot-shape-model.ts'

const catalog: SurfaceTemplateCatalog = {
  surfaces: [{
    id: 'mini-surface',
    title: 'Mini Surface',
    regions: [{ id: 'primary', label: 'Primary', role: 'primary-system', order: 0 }],
    lenses: [],
    widgets: [
      {
        id: 'reactor-vessel',
        label: 'Reactor Vessel',
        region: 'primary',
        role: 'reactor-vessel',
        binds: [{ key: 'power', variablePath: 'core.totalThermalPowerMw', digits: 0 }],
      },
      {
        id: 'status',
        label: 'Core status',
        region: 'primary',
        binds: [{ key: 'cooling', variablePath: 'core.coreCoolingAvailabilityFraction', digits: 2, display: 'percent' }],
      },
    ],
    paths: [{
      id: 'core-link',
      service: 'primary',
      binds: [{ key: 'flow', variablePath: 'rcs-hot-leg-a.flowKgPerS', digits: 0 }],
    }],
  }],
}

const document: PenpotDesignDocument = {
  roots: [{
    id: 'surface-root',
    name: 'LB|surface|id=mini-surface|library=ops-library-a|version=1.0.0',
    x: 0,
    y: 0,
    width: 800,
    height: 480,
    children: [
      {
        id: 'widget-reactor-vessel',
        name: 'LB|widget|id=reactor-vessel|type=vessel|component=core',
        x: 120,
        y: 120,
        width: 160,
        height: 220,
        children: [{ id: 'reactor-port-outlet', name: 'port / outlet', x: 276, y: 216, width: 8, height: 8, children: [] }],
      },
      {
        id: 'widget-status',
        name: 'LB|widget|id=status|type=numericReadout|component=core',
        x: 360,
        y: 120,
        width: 180,
        height: 64,
        children: [{ id: 'status-port-inlet', name: 'port / inlet', x: 356, y: 148, width: 8, height: 8, children: [] }],
      },
      {
        id: 'path-core-link',
        name: 'LB|path|id=core-link|from=reactor-vessel.outlet|to=status.inlet|connection=rcs-hot-leg-a',
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        children: [],
      },
    ],
  }],
}

describe('process surface penpot export builder', () => {
  test('builds normalized design source from LB annotations', () => {
    const graph = compilePlantGraph(pressurizedWaterReactorPlantSpec, processPlantComponentRegistry)
    const built = buildNormalizedSurfaceFromDocument({ document, catalog })
    expect(built.issues).toEqual([])
    const normalized = normalizePenpotDesignSource(built.surface)
    const surface = generateProcessSurfaceFromPenpotSource({ source: normalized, graph })
    expect(surface.id).toBe('mini-surface')
    expect(surface.widgets.map(widget => widget.id)).toEqual(['reactor-vessel', 'status'])
    expect(surface.paths.map(path => path.id)).toEqual(['core-link'])
  })

  test('reports build errors without throwing', () => {
    const brokenDocument: PenpotDesignDocument = {
      roots: [{
        id: 'broken-root',
        name: 'LB|surface|id=unknown-surface|library=ops-library-a|version=1.0.0',
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        children: [],
      }],
    }
    const built = buildNormalizedSurfaceFromDocument({ document: brokenDocument, catalog })
    expect(built.surface).toBeUndefined()
    expect(built.issues[0]?.code).toBe('build-failed')
  })
})
