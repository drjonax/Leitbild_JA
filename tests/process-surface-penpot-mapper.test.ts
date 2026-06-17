import { describe, expect, test } from 'bun:test'
import {
  compilePlantGraph,
  generateProcessSurfaceFromPenpotSource,
  normalizePenpotDesignSource,
  pressurizedWaterReactorPlantSpec,
  processPlantComponentRegistry,
} from '../src/packs/process-plant/index.ts'

const basePayload = {
  schemaVersion: 1,
  sourceKind: 'penpot',
  designLibraryId: 'ops-library-a',
  designLibraryVersion: '1.0.0',
  id: 'mini-surface',
  title: 'Mini Surface',
  designSize: { width: 800, height: 480 },
  regions: [
    { id: 'primary', label: 'Primary', role: 'primary-system', order: 0 },
  ],
  lenses: [],
  widgets: [
    {
      id: 'reactor-vessel',
      type: 'vessel',
      label: 'Reactor Vessel',
      region: 'primary',
      role: 'reactor-vessel',
      componentIds: ['core'],
      geometry: { x: 120, y: 120, width: 160, height: 220 },
      binds: [
        { key: 'power', variablePath: 'core.totalThermalPowerMw', digits: 0 },
      ],
      ports: [{ name: 'outlet', x: 160, y: 100 }],
    },
    {
      id: 'status',
      type: 'numericReadout',
      label: 'Core status',
      region: 'primary',
      componentIds: [],
      geometry: { x: 360, y: 120, width: 180, height: 64 },
      binds: [
        { key: 'cooling', variablePath: 'core.coreCoolingAvailabilityFraction', digits: 2, display: 'percent' },
      ],
      ports: [{ name: 'inlet', x: 0, y: 32 }],
    },
  ],
  paths: [
    {
      id: 'core-link',
      connectionId: 'rcs-hot-leg-a',
      fromWidgetId: 'reactor-vessel',
      fromPortName: 'outlet',
      toWidgetId: 'status',
      toPortName: 'inlet',
      waypoints: [{ x: 320, y: 220 }],
      binds: [{ key: 'flow', variablePath: 'rcs-hot-leg-a.flowKgPerS', digits: 0 }],
      service: 'primary',
    },
  ],
} as const

describe('process surface penpot mapper', () => {
  test('maps normalized payload into process surface definition', () => {
    const graph = compilePlantGraph(pressurizedWaterReactorPlantSpec, processPlantComponentRegistry)
    const normalized = normalizePenpotDesignSource(basePayload)
    const definition = generateProcessSurfaceFromPenpotSource({ source: normalized, graph })
    expect(definition.id).toBe('mini-surface')
    expect(definition.widgets.length).toBe(2)
    expect(String(definition.paths[0]?.source?.connectionId)).toBe('rcs-hot-leg-a')
  })

  test('rejects unknown simulation variable paths', () => {
    const graph = compilePlantGraph(pressurizedWaterReactorPlantSpec, processPlantComponentRegistry)
    const normalized = normalizePenpotDesignSource({
      ...basePayload,
      widgets: [
        {
          ...basePayload.widgets[0],
          binds: [{ key: 'power', variablePath: 'core.notARealValue' }],
        },
        basePayload.widgets[1],
      ],
    })
    expect(() => generateProcessSurfaceFromPenpotSource({ source: normalized, graph })).toThrow('unknown simulation variable path')
  })
})
