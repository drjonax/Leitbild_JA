import { describe, expect, test } from 'bun:test'
import { createCompositePack } from '../src/core/packs/composite.ts'
import { nowIso } from '../src/core/model/index.ts'
import { processPlantPack } from '../src/packs/process-plant/pack.ts'
import { weatherPack } from '../src/packs/weather/pack.ts'
import { createDirectRoutingAdapter } from '../src/routing/direct-adapter.ts'

describe('pack display protocol', () => {
  test('composite pack exposes process display capability and object display mapping', async () => {
    const composite = createCompositePack({
      id: 'composite:test',
      name: 'Composite test',
      packs: [processPlantPack, weatherPack],
    })
    const object = await processPlantPack.scenario!.expandObject({
      pack: 'process-plant',
      type: 'unit',
      id: 'process-unit:test',
      label: 'Unit Test',
      systemId: 'unit-a',
      location: [10.0, 59.0],
    }, {
      at: nowIso(),
      objects: [],
      objectById: () => undefined,
      routing: createDirectRoutingAdapter(),
      providerConfigs: {},
    })
    const capabilities = composite.displayCapabilities ?? []
    expect(capabilities.some(capability => capability.id === 'process-plant.surface')).toBe(true)
    const displays = composite.displaysForObject?.(object, { objects: [object] }) ?? []
    expect(displays.some(display => display.capabilityId === 'process-plant.surface')).toBe(true)
  })
})
