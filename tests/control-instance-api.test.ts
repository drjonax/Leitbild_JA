import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import type { ControlInstanceId, DomainEvent, OperationalObject, SimulationClockState } from '../src/core/model/index.ts'
import { deleteObjectCommandKind, geoPointFromLonLat } from '../src/core/model/index.ts'
import { handleControlInstanceApi } from '../src/core/api/control-instance-routes.ts'
import { createControlInstanceRegistry } from '../src/core/control-instances/registry.ts'
import type { ControlInstanceRegistry } from '../src/core/control-instances/registry.ts'
import { createLocalAmbulanceSimulationAdapter } from '../src/packs/ambulance/sim/adapter.ts'
import { setDestinationCommandKind } from '../src/packs/ambulance/commands.ts'
import { createDirectRoutingAdapter } from '../src/routing/direct-adapter.ts'
import { ambulancePack } from '../src/packs/ambulance/pack.ts'
import { assetArrivedAtTargetSignalType } from '../src/packs/ambulance/sim/interactions.ts'
import { createLocalTrafficSimulationAdapter } from '../src/packs/traffic/sim/adapter.ts'
import { trafficPack } from '../src/packs/traffic/pack.ts'
import { createLocalWeatherSimulationAdapter } from '../src/packs/weather/sim/adapter.ts'
import { weatherPack } from '../src/packs/weather/pack.ts'
import { createLocalProcessPlantSimulationAdapter } from '../src/packs/process-plant/sim/adapter.ts'
import { processPlantPack } from '../src/packs/process-plant/pack.ts'
import { createTestScenarioCatalog } from './helpers.ts'
import { osloAmbulanceScenario } from '../src/scenarios/index.ts'
import type { NormalizedDesignSurface } from '../src/packs/process-plant/surfaces/design-sources/model.ts'

interface ApiResponse<T> {
  readonly status: number
  readonly body: T
}

const createTestRegistry = async (): Promise<ControlInstanceRegistry> => {
  const dataDir = await mkdtemp(join(tmpdir(), 'leitbild-api-test-'))
  return createControlInstanceRegistry({
    dataDir,
    scenarioCatalog: createTestScenarioCatalog(),
    simulationAdapters: [
      createLocalAmbulanceSimulationAdapter({ routing: createDirectRoutingAdapter() }),
      createLocalTrafficSimulationAdapter(),
      createLocalWeatherSimulationAdapter(),
    ],
    interactionHandlers: [ambulancePack, trafficPack, weatherPack].flatMap(pack => pack.interactionHandlers ?? []),
  })
}

const createProcessPlantTestRegistry = async (): Promise<ControlInstanceRegistry> => {
  const dataDir = await mkdtemp(join(tmpdir(), 'leitbild-process-preview-api-test-'))
  return createControlInstanceRegistry({
    dataDir,
    scenarioCatalog: createTestScenarioCatalog(),
    simulationAdapters: [
      createLocalProcessPlantSimulationAdapter(),
      createLocalAmbulanceSimulationAdapter({ routing: createDirectRoutingAdapter() }),
      createLocalTrafficSimulationAdapter(),
      createLocalWeatherSimulationAdapter(),
    ],
    interactionHandlers: [processPlantPack, ambulancePack, trafficPack, weatherPack]
      .flatMap(pack => pack.interactionHandlers ?? []),
  })
}

const withTemporaryEnv = async (
  overrides: Record<string, string | undefined>,
  run: () => Promise<void>,
): Promise<void> => {
  const previous = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, process.env[key])
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    await run()
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

const loadPreviewSurfacePayload = (): NormalizedDesignSurface =>
  JSON.parse(readFileSync(resolve(
    import.meta.dir,
    '../src/packs/process-plant/surfaces/design-sources/artifacts/ops-library-a/unit-overview.1.0.0.json',
  ), 'utf8')) as NormalizedDesignSurface

const callRoute = async <T>(
  registry: ControlInstanceRegistry,
  path: string,
  init?: RequestInit,
  websocketClients?: ReadonlyArray<{ readonly id: ControlInstanceId; readonly websocketClientCount: number }>,
): Promise<ApiResponse<T>> => {
  const request = new Request(`http://leitbild.test${path}`, init)
  const response = await handleControlInstanceApi(request, new URL(request.url), {
    registry,
    ...(websocketClients === undefined ? {} : { websocketClients }),
  })
  if (!response) throw new Error(`route did not handle ${init?.method ?? 'GET'} ${path}`)
  const body = await response.json() as T
  return { status: response.status, body }
}

describe('control instance API', () => {
  test('exposes coarse capabilities for a loaded control instance', async () => {
    const registry = await createTestRegistry()
    try {
      await callRoute(registry, '/api/control-instances/sandbox', { method: 'POST' })

      const capabilities = await callRoute<{
        readonly controlInstanceId: ControlInstanceId
        readonly scenarioId: string | null
        readonly activePackIds: readonly string[]
        readonly acceptedCommandKinds: readonly string[]
        readonly queryKinds: Record<string, readonly string[]>
        readonly wikiRefs: readonly { readonly name: string; readonly url: string }[]
      }>(
        registry,
        '/api/control-instances/sandbox/capabilities',
      )

      expect(capabilities.status).toBe(200)
      expect(capabilities.body.controlInstanceId).toBe('sandbox' as ControlInstanceId)
      expect(capabilities.body.scenarioId).toBe('oslo-ambulance')
      expect(capabilities.body.activePackIds).toEqual(['ambulance', 'traffic', 'weather'])
      expect(capabilities.body.acceptedCommandKinds).toContain(setDestinationCommandKind)
      expect(capabilities.body.queryKinds.ambulance).toContain('ambulance.dispatchState')
      expect(capabilities.body.queryKinds.traffic).toContain('traffic.conditions')
      expect(capabilities.body.queryKinds.weather).toContain('weather.sampleAtPoint')
      expect(capabilities.body.wikiRefs).toEqual([
        { name: 'Leitbild ambulance wiki', url: 'https://github.com/samsinn-wikis/leitbild-ambulance' },
      ])
    } finally {
      await registry.close('sandbox' as ControlInstanceId)
    }
  })

  test('returns 404 for capabilities on an unknown control instance', async () => {
    const registry = await createTestRegistry()
    const missing = await callRoute<{ readonly error: { readonly code: string } }>(
      registry,
      '/api/control-instances/missing/capabilities',
    )

    expect(missing.status).toBe(404)
    expect(missing.body.error.code).toBe('control_instance_not_found')
  })

  test('lists and fetches scenario definitions', async () => {
    const registry = await createTestRegistry()
    const listed = await callRoute<{ readonly defaultScenarioId: string; readonly scenarios: readonly { readonly id: string; readonly title: string; readonly description?: string; readonly packs?: readonly string[]; readonly requiredProviderIds?: readonly string[] }[] }>(
      registry,
      '/api/scenarios',
    )
    expect(listed.status).toBe(200)
    expect(listed.body.defaultScenarioId).toBe('oslo-ambulance')
    expect(listed.body.scenarios.map(scenario => scenario.id)).toContain('oslo-ambulance')
    expect(listed.body.scenarios.map(scenario => scenario.id)).toContain('halden')
    expect(listed.body.scenarios.map(scenario => scenario.id)).toContain('halden-process-plant-demo')
    const oslo = listed.body.scenarios.find(scenario => scenario.id === 'oslo-ambulance')
    expect(oslo?.title).toBe('Oslo ambulance tutorial')
    expect(oslo?.packs).toBeUndefined()
    expect(oslo?.requiredProviderIds).toBeUndefined()

    const fetched = await callRoute<{ readonly scenario: { readonly id: string; readonly packs: readonly string[]; readonly initialObjects: readonly unknown[] } }>(
      registry,
      '/api/scenarios/oslo-ambulance',
    )
    expect(fetched.status).toBe(200)
    expect(fetched.body.scenario.id).toBe('oslo-ambulance')
    expect(fetched.body.scenario.packs).toEqual(['ambulance', 'traffic', 'weather'])
    expect(fetched.body.scenario.initialObjects).toHaveLength(osloAmbulanceScenario.initialObjects.length)
  })

  test('loads the Halden process-plant multi-pack scenario', async () => {
    const registry = await createTestRegistry()
    const fetched = await callRoute<{ readonly scenario: { readonly id: string; readonly packs: readonly string[]; readonly initialObjects: readonly { readonly domain: string }[]; readonly processSystems: readonly { readonly id: string }[] } }>(
      registry,
      '/api/scenarios/halden-process-plant-demo',
    )
    expect(fetched.status).toBe(200)
    expect(fetched.body.scenario.packs).toEqual(['process-plant', 'ambulance', 'weather'])
    expect(fetched.body.scenario.initialObjects.filter(object => object.domain === 'process-plant')).toHaveLength(6)
    expect(fetched.body.scenario.processSystems).toHaveLength(6)
  })

  test('joins a named control instance and exposes objects', async () => {
    const registry = await createTestRegistry()
    try {
      const joined = await callRoute<{ readonly id: ControlInstanceId; readonly scenario?: { readonly id: string; readonly packs: readonly string[] }; readonly snapshot: { readonly objects: readonly { readonly id: string; readonly kind: string }[] } }>(
        registry,
        '/api/control-instances/sandbox',
        { method: 'POST' },
      )
      expect(joined.status).toBe(200)
      expect(joined.body.id).toBe('sandbox' as ControlInstanceId)
      expect(joined.body.scenario?.id).toBe('oslo-ambulance')
      expect(joined.body.scenario?.packs).toEqual(['ambulance', 'traffic', 'weather'])
      expect(joined.body.snapshot.objects).toHaveLength(osloAmbulanceScenario.initialObjects.length)

      const objects = await callRoute<{ readonly objects: readonly { readonly id: string; readonly kind: string }[] }>(
        registry,
        '/api/control-instances/sandbox/objects',
      )
      expect(objects.status).toBe(200)
      expect(objects.body.objects.map(object => object.kind).sort()).toEqual(
        osloAmbulanceScenario.initialObjects.map(object => object.kind).sort(),
      )
    } finally {
      await registry.close('sandbox' as ControlInstanceId)
    }
  })

  test('routes generic pack queries to active simulation providers', async () => {
    const registry = await createTestRegistry()
    try {
      await callRoute(
        registry,
        '/api/control-instances/query-sandbox',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'oslo-ambulance' }),
        },
      )

      const weather = await callRoute<{ readonly response: { readonly ok: boolean; readonly result?: { readonly state?: unknown } } }>(
        registry,
        '/api/control-instances/query-sandbox/queries',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            packId: 'weather',
            kind: 'weather.sampleAtPoint',
            payload: { point: geoPointFromLonLat(10.7522, 59.9139) },
          }),
        },
      )
      expect(weather.status).toBe(200)
      expect(weather.body.response.ok).toBe(true)
      expect(weather.body.response.result?.state).toBeTruthy()

      const ambulance = await callRoute<{ readonly response: { readonly ok: boolean; readonly result?: { readonly ambulances?: readonly unknown[] } } }>(
        registry,
        '/api/control-instances/query-sandbox/queries',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            packId: 'ambulance',
            kind: 'ambulance.dispatchState',
            payload: {},
          }),
        },
      )
      expect(ambulance.status).toBe(200)
      expect(ambulance.body.response.ok).toBe(true)
      expect(ambulance.body.response.result?.ambulances?.length).toBeGreaterThan(0)

      const traffic = await callRoute<{ readonly response: { readonly ok: boolean; readonly result?: { readonly conditions?: readonly unknown[] } } }>(
        registry,
        '/api/control-instances/query-sandbox/queries',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            packId: 'traffic',
            kind: 'traffic.conditions',
            payload: {},
          }),
        },
      )
      expect(traffic.status).toBe(200)
      expect(traffic.body.response.ok).toBe(true)
      expect(traffic.body.response.result?.conditions?.length).toBeGreaterThan(0)
    } finally {
      await registry.close('query-sandbox' as ControlInstanceId)
    }
  })

  test('joins a named control instance from an explicit scenario id and rejects unknown scenarios', async () => {
    const registry = await createTestRegistry()
    try {
      const joined = await callRoute<{ readonly id: ControlInstanceId; readonly snapshot: { readonly objects: readonly unknown[] } }>(
        registry,
        '/api/control-instances/scenario-sandbox',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'oslo-ambulance' }),
        },
      )
      expect(joined.status).toBe(200)
      expect(joined.body.snapshot.objects).toHaveLength(osloAmbulanceScenario.initialObjects.length)

      const rejected = await callRoute<{ readonly error: { readonly code: string } }>(
        registry,
        '/api/control-instances/bad-scenario-sandbox',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'missing-scenario' }),
        },
      )
      expect(rejected.status).toBe(404)
      expect(rejected.body.error.code).toBe('scenario_not_found')
    } finally {
      await registry.close('scenario-sandbox' as ControlInstanceId)
    }
  })

  test('resets a control instance from a scenario, emits a reset boundary, and preserves monotonic sequence', async () => {
    const registry = await createTestRegistry()
    try {
      const joined = await callRoute<{ readonly snapshot: { readonly objects: readonly { readonly id: string; readonly kind: string }[] } }>(
        registry,
        '/api/control-instances/reset-sandbox',
        { method: 'POST' },
      )
      const runtime = registry.get('reset-sandbox' as ControlInstanceId)
      if (!runtime) throw new Error('missing reset test runtime')
      const notifications: DomainEvent[][] = []
      const unsubscribe = runtime.subscribe(notification => {
        notifications.push([...notification.events])
      })
      const hospital = joined.body.snapshot.objects.find(object => object.kind === 'facility')
      if (!hospital) throw new Error('missing reset test hospital')

      const deleted = await callRoute<{ readonly result: { readonly ok: boolean } }>(
        registry,
        '/api/control-instances/reset-sandbox/commands',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: deleteObjectCommandKind,
            targetObjectIds: [hospital.id],
            payload: { objectId: hospital.id },
          }),
        },
      )
      expect(deleted.body.result.ok).toBe(true)
      const previousSeq = runtime.snapshot().seq

      const reset = await callRoute<{ readonly snapshot: { readonly objects: readonly unknown[]; readonly seq: number } }>(
        registry,
        '/api/control-instances/reset-sandbox/reset',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'oslo-ambulance' }),
        },
      )
      unsubscribe()
      const resetEvent = notifications.flat().find(event => event.type === 'controlInstance.reset')
      expect(reset.status).toBe(200)
      expect(resetEvent).toMatchObject({
        type: 'controlInstance.reset',
        previousSeq,
        previousScenarioId: 'oslo-ambulance',
        scenarioId: 'oslo-ambulance',
      })
      expect(reset.body.snapshot.seq).toBeGreaterThan(resetEvent?.seq ?? 0)
      expect(reset.body.snapshot.objects).toHaveLength(osloAmbulanceScenario.initialObjects.length)
    } finally {
      await registry.close('reset-sandbox' as ControlInstanceId)
    }
  })

  test('rejects reset with an unknown scenario id', async () => {
    const registry = await createTestRegistry()
    const rejected = await callRoute<{ readonly error: { readonly code: string } }>(
      registry,
      '/api/control-instances/reset-unknown-scenario/reset',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioId: 'missing-scenario' }),
      },
    )
    expect(rejected.status).toBe(404)
    expect(rejected.body.error.code).toBe('scenario_not_found')
  })

  test('creates and lists known control instances', async () => {
    const registry = await createTestRegistry()
    try {
      const created = await callRoute<{ readonly id: ControlInstanceId; readonly snapshot: { readonly objects: readonly unknown[]; readonly seq: number } }>(
        registry,
        '/api/control-instances',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'api-created' }),
        },
      )
      expect(created.status).toBe(201)
      expect(created.body.id).toBe('api-created' as ControlInstanceId)
      expect(created.body.snapshot.objects).toHaveLength(osloAmbulanceScenario.initialObjects.length)

      const listed = await callRoute<{ readonly controlInstances: readonly { readonly id: string; readonly scenarioId: string | null; readonly runId: string | null; readonly loaded: boolean; readonly objectCount: number | null; readonly snapshotSeq: number | null; readonly websocketClientCount: number }[] }>(
        registry,
        '/api/control-instances',
      )
      expect(listed.body.controlInstances).toContainEqual({
        id: 'api-created',
        scenarioId: 'oslo-ambulance',
        runId: null,
        loaded: true,
        objectCount: osloAmbulanceScenario.initialObjects.length,
        snapshotSeq: created.body.snapshot.seq,
        websocketClientCount: 0,
      })
    } finally {
      await registry.close('api-created' as ControlInstanceId)
    }
  })

  test('lists scenario-first run metadata for routable control instances', async () => {
    const registry = await createTestRegistry()
    try {
      await callRoute(
        registry,
        '/api/control-instances/halden%3Asandbox',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'halden' }),
        },
      )

      const listed = await callRoute<{ readonly controlInstances: readonly { readonly id: string; readonly scenarioId: string | null; readonly runId: string | null; readonly websocketClientCount: number }[] }>(
        registry,
        '/api/control-instances',
      )

      expect(listed.body.controlInstances).toContainEqual(expect.objectContaining({
        id: 'halden:sandbox',
        scenarioId: 'halden',
        runId: 'sandbox',
        websocketClientCount: 0,
      }))
    } finally {
      await registry.close('halden:sandbox' as ControlInstanceId)
    }
  })

  test('deletes runs only when no websocket users are connected', async () => {
    const registry = await createTestRegistry()
    const controlInstanceId = 'halden:sandbox' as ControlInstanceId
    try {
      await callRoute(
        registry,
        '/api/control-instances/halden%3Asandbox',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'halden' }),
        },
      )

      const blocked = await callRoute<{ readonly error: { readonly code: string } }>(
        registry,
        '/api/control-instances/halden%3Asandbox',
        { method: 'DELETE' },
        [{ id: controlInstanceId, websocketClientCount: 1 }],
      )
      expect(blocked.status).toBe(409)
      expect(blocked.body.error.code).toBe('control_instance_has_users')
      expect(registry.get(controlInstanceId)).toBeDefined()

      const deleted = await callRoute<{ readonly id: ControlInstanceId; readonly deleted: true }>(
        registry,
        '/api/control-instances/halden%3Asandbox',
        { method: 'DELETE' },
      )
      expect(deleted.status).toBe(200)
      expect(deleted.body).toEqual({ id: controlInstanceId, deleted: true })
      expect(registry.get(controlInstanceId)).toBeUndefined()
      expect(await registry.listKnown()).not.toContainEqual(expect.objectContaining({ id: controlInstanceId }))
    } finally {
      await registry.close(controlInstanceId)
    }
  })

  test('creates control instances from explicit scenario ids and rejects unknown scenarios', async () => {
    const registry = await createTestRegistry()
    try {
      const created = await callRoute<{ readonly id: ControlInstanceId; readonly scenario?: { readonly id: string }; readonly snapshot: { readonly objects: readonly unknown[] } }>(
        registry,
        '/api/control-instances',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'api-scenario-created', scenarioId: 'oslo-ambulance' }),
        },
      )
      expect(created.status).toBe(201)
      expect(created.body.scenario?.id).toBe('oslo-ambulance')
      expect(created.body.snapshot.objects).toHaveLength(osloAmbulanceScenario.initialObjects.length)

      const rejected = await callRoute<{ readonly error: { readonly code: string } }>(
        registry,
        '/api/control-instances',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'api-unknown-scenario', scenarioId: 'missing-scenario' }),
        },
      )
      expect(rejected.status).toBe(404)
      expect(rejected.body.error.code).toBe('scenario_not_found')
    } finally {
      await registry.close('api-scenario-created' as ControlInstanceId)
    }
  })

  test('records command events with actor and client attribution', async () => {
    const registry = await createTestRegistry()
    try {
      const joined = await callRoute<{ readonly snapshot: { readonly objects: readonly { readonly id: string; readonly kind: string }[] } }>(
        registry,
        '/api/control-instances/sandbox',
        { method: 'POST' },
      )
      const ambulance = joined.body.snapshot.objects.find(object => object.kind === 'mobile_entity')
      const incident = joined.body.snapshot.objects.find(object => object.kind === 'incident')
      if (!ambulance || !incident) throw new Error('missing API test objects')

      const command = await callRoute<{ readonly result: { readonly ok: boolean } }>(
        registry,
        '/api/control-instances/sandbox/commands',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actorId: 'actor:test-api-operator',
            clientId: 'client:test-map',
            idempotencyKey: 'api-command-attribution',
            kind: setDestinationCommandKind,
            targetObjectIds: [ambulance.id, incident.id],
            payload: {
              ambulanceId: ambulance.id,
              destinationId: incident.id,
            },
          }),
        },
      )
      expect(command.status).toBe(200)
      expect(command.body.result.ok).toBe(true)

      const events = await callRoute<{ readonly events: readonly { readonly seq: number; readonly type: string; readonly command?: { readonly actorId: string; readonly clientId?: string; readonly idempotencyKey?: string } }[] }>(
        registry,
        '/api/control-instances/sandbox/events',
      )
      const issued = events.body.events.find(event => event.type === 'command.issued')
      expect(issued?.command?.actorId).toBe('actor:test-api-operator')
      expect(issued?.command?.clientId).toBe('client:test-map')
      expect(issued?.command?.idempotencyKey).toBe('api-command-attribution')
      if (!issued) throw new Error('missing command issued event')

      const afterIssued = await callRoute<{ readonly events: readonly { readonly type: string; readonly command?: { readonly clientId?: string } }[] }>(
        registry,
        `/api/control-instances/sandbox/events?afterSeq=${issued.seq}`,
      )
      expect(afterIssued.body.events.every(event => event.type !== 'command.issued')).toBe(true)
      const snapshot = await callRoute<{ readonly snapshot: { readonly objects: readonly OperationalObject[] } }>(
        registry,
        '/api/control-instances/sandbox/snapshot',
      )
      const updatedAmbulance = snapshot.body.snapshot.objects.find(object => object.id === ambulance.id)
      expect(updatedAmbulance?.spatial.route?.planned).toBeDefined()
    } finally {
      await registry.close('sandbox' as ControlInstanceId)
    }
  })

  test('updates the control instance clock and pauses provider motion', async () => {
    const registry = await createTestRegistry()
    try {
      const joined = await callRoute<{ readonly snapshot: { readonly clock?: SimulationClockState; readonly objects: readonly OperationalObject[] } }>(
        registry,
        '/api/control-instances/clock-sandbox',
        { method: 'POST' },
      )
      expect(joined.body.snapshot.clock?.paused).toBe(false)
      const ambulance = joined.body.snapshot.objects.find(object => object.kind === 'mobile_entity' && object.operational.status === 'available')
      const incident = joined.body.snapshot.objects.find(object => object.kind === 'incident')
      if (!ambulance || !incident) throw new Error('missing clock API test objects')

      await callRoute(registry, '/api/control-instances/clock-sandbox/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: setDestinationCommandKind,
          targetObjectIds: [ambulance.id, incident.id],
          payload: {
            ambulanceId: ambulance.id,
            destinationId: incident.id,
          },
        }),
      })

      const paused = await callRoute<{ readonly clock: SimulationClockState }>(
        registry,
        '/api/control-instances/clock-sandbox/clock',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paused: true }),
        },
      )
      expect(paused.body.clock.paused).toBe(true)

      const pauseStart = await callRoute<{ readonly snapshot: { readonly objects: readonly OperationalObject[] } }>(
        registry,
        '/api/control-instances/clock-sandbox/snapshot',
      )
      const pausedStartPoint = pauseStart.body.snapshot.objects.find(object => object.id === ambulance.id)?.spatial.position?.point.coordinates.join(',')
      await Bun.sleep(1_100)
      const pauseEnd = await callRoute<{ readonly snapshot: { readonly objects: readonly OperationalObject[] } }>(
        registry,
        '/api/control-instances/clock-sandbox/snapshot',
      )
      expect(pauseEnd.body.snapshot.objects.find(object => object.id === ambulance.id)?.spatial.position?.point.coordinates.join(',')).toBe(pausedStartPoint)

      const resumed = await callRoute<{ readonly clock: SimulationClockState }>(
        registry,
        '/api/control-instances/clock-sandbox/clock',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paused: false }),
        },
      )
      expect(resumed.body.clock.paused).toBe(false)
      await Bun.sleep(1_100)
      const moved = await callRoute<{ readonly snapshot: { readonly objects: readonly OperationalObject[] } }>(
        registry,
        '/api/control-instances/clock-sandbox/snapshot',
      )
      expect(moved.body.snapshot.objects.find(object => object.id === ambulance.id)?.spatial.position?.point.coordinates.join(',')).not.toBe(pausedStartPoint)
    } finally {
      await registry.close('clock-sandbox' as ControlInstanceId)
    }
  })

  test('scopes event reads by control instance', async () => {
    const registry = await createTestRegistry()
    try {
      await callRoute(registry, '/api/control-instances/alpha', { method: 'POST' })
      await callRoute(registry, '/api/control-instances/beta', { method: 'POST' })

      const alphaEvents = await callRoute<{ readonly events: readonly { readonly controlInstanceId: string }[] }>(
        registry,
        '/api/control-instances/alpha/events',
      )
      const betaEvents = await callRoute<{ readonly events: readonly { readonly controlInstanceId: string }[] }>(
        registry,
        '/api/control-instances/beta/events',
      )

      expect(alphaEvents.body.events.every(event => event.controlInstanceId === 'alpha')).toBe(true)
      expect(betaEvents.body.events.every(event => event.controlInstanceId === 'beta')).toBe(true)
    } finally {
      await registry.close('alpha' as ControlInstanceId)
      await registry.close('beta' as ControlInstanceId)
    }
  })

  test('deletes objects through the core command path and clears dangling targets', async () => {
    const registry = await createTestRegistry()
    try {
      const joined = await callRoute<{ readonly snapshot: { readonly objects: readonly OperationalObject[] } }>(
        registry,
        '/api/control-instances/sandbox',
        { method: 'POST' },
      )
      const ambulance = joined.body.snapshot.objects.find(object => object.kind === 'mobile_entity')
      const incident = joined.body.snapshot.objects.find(object => object.kind === 'incident')
      if (!ambulance || !incident) throw new Error('missing API test objects')

      await callRoute(registry, '/api/control-instances/sandbox/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actorId: 'actor:test-api-operator',
          kind: setDestinationCommandKind,
          targetObjectIds: [ambulance.id, incident.id],
          payload: {
            ambulanceId: ambulance.id,
            destinationId: incident.id,
          },
        }),
      })

      const deleted = await callRoute<{ readonly result: { readonly ok: boolean; readonly reason?: string } }>(
        registry,
        '/api/control-instances/sandbox/commands',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actorId: 'actor:test-api-operator',
            kind: deleteObjectCommandKind,
            targetObjectIds: [incident.id],
            payload: { objectId: incident.id },
          }),
        },
      )
      expect(deleted.body.result.ok).toBe(true)

      const snapshot = await callRoute<{ readonly snapshot: { readonly objects: readonly OperationalObject[] } }>(
        registry,
        '/api/control-instances/sandbox/snapshot',
      )
      expect(snapshot.body.snapshot.objects.some(object => object.id === incident.id)).toBe(false)
      const cleanedAmbulance = snapshot.body.snapshot.objects.find(object => object.id === ambulance.id)
      expect(cleanedAmbulance?.tasking?.currentTaskId).toBeUndefined()
      expect(cleanedAmbulance?.spatial.route).toBeUndefined()
      expect(cleanedAmbulance?.operational.intent).toBeUndefined()
    } finally {
      await registry.close('sandbox' as ControlInstanceId)
    }
  })

  test('accepts interaction signals through the API and commits notification effects', async () => {
    const registry = await createTestRegistry()
    try {
      const joined = await callRoute<{ readonly snapshot: { readonly objects: readonly { readonly id: string; readonly kind: string; readonly domainData?: unknown }[] } }>(
        registry,
        '/api/control-instances/sandbox',
        { method: 'POST' },
      )
      const ambulance = joined.body.snapshot.objects.find(object => object.kind === 'mobile_entity')
      const incident = joined.body.snapshot.objects.find(object => object.kind === 'incident')
      if (!ambulance || !incident) throw new Error('missing API test objects')

      const signal = await callRoute<{ readonly signal: { readonly type: string } }>(
        registry,
        '/api/control-instances/sandbox/signals',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actorId: 'actor:test-api-operator',
            source: { kind: 'object', id: ambulance.id },
            type: assetArrivedAtTargetSignalType,
            targetObjectIds: [incident.id],
            payload: { targetObjectId: incident.id },
          }),
        },
      )
      expect(signal.status).toBe(202)
      expect(signal.body.signal.type).toBe(assetArrivedAtTargetSignalType)

      const events = await callRoute<{ readonly events: readonly { readonly type: string }[] }>(
        registry,
        '/api/control-instances/sandbox/events',
      )
      expect(events.body.events.some(event => event.type === 'interaction.signal.received')).toBe(true)
      expect(events.body.events.some(event => event.type === 'notification.emitted')).toBe(true)

      const objects = await callRoute<{ readonly objects: readonly { readonly id: string; readonly domainData?: unknown }[] }>(
        registry,
        '/api/control-instances/sandbox/objects',
      )
      expect(objects.body.objects.map(object => object.id).sort()).toEqual(joined.body.snapshot.objects.map(object => object.id).sort())
    } finally {
      await registry.close('sandbox' as ControlInstanceId)
    }
  })

  test('returns 404 for a missing control instance object list', async () => {
    const registry = await createTestRegistry()
    const response = await callRoute<{ readonly error: { readonly code: string; readonly message: string } }>(
      registry,
      '/api/control-instances/missing/objects',
    )
    expect(response.status).toBe(404)
    expect(response.body.error).toEqual({
      code: 'control_instance_not_found',
      message: 'control instance not found',
    })
  })

  test('returns structured errors for invalid control instance ids', async () => {
    const registry = await createTestRegistry()
    const response = await callRoute<{ readonly error: { readonly code: string } }>(
      registry,
      '/api/control-instances/not allowed',
      { method: 'POST' },
    )
    expect(response.status).toBe(400)
    expect(response.body.error.code).toBe('invalid_request')
  })

  test('gates process-surface preview routes behind the feature flag', async () => {
    const registry = await createProcessPlantTestRegistry()
    try {
      await callRoute(
        registry,
        '/api/control-instances/preview-disabled',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'halden-process-plant-demo' }),
        },
      )
      await withTemporaryEnv({
        LEITBILD_ENABLE_SURFACE_PREVIEW_PUSH: 'false',
        LEITBILD_SURFACE_PREVIEW_ALLOWED_HOSTS: 'leitbild.test',
      }, async () => {
        const response = await callRoute<{ readonly error: { readonly code: string } }>(
          registry,
          '/api/control-instances/preview-disabled/process-surface-preview',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemId: 'unit-1',
              surfaceId: 'unit-overview',
              designLibraryId: 'ops-library-a',
              surface: loadPreviewSurfacePayload(),
            }),
          },
        )
        expect(response.status).toBe(404)
        expect(response.body.error.code).toBe('preview_not_enabled')
      })
    } finally {
      await registry.close('preview-disabled' as ControlInstanceId)
    }
  })

  test('applies, replays, and clears process-surface previews while keeping values runtime-backed', async () => {
    const registry = await createProcessPlantTestRegistry()
    try {
      const joined = await callRoute<{ readonly snapshot: { readonly objects: readonly OperationalObject[] } }>(
        registry,
        '/api/control-instances/preview-live',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'halden-process-plant-demo' }),
        },
      )
      const processDisplayObject = joined.body.snapshot.objects.find(object =>
        object.domain === 'process-plant'
        && typeof (object.domainData as { readonly systemId?: unknown } | undefined)?.systemId === 'string')
      if (!processDisplayObject) throw new Error('missing process display object')
      const systemId = (processDisplayObject.domainData as { readonly systemId: string }).systemId
      const previewPayload = {
        ...loadPreviewSurfacePayload(),
        title: 'Unit Overview (Preview API Test)',
      } satisfies NormalizedDesignSurface

      await withTemporaryEnv({
        LEITBILD_ENABLE_SURFACE_PREVIEW_PUSH: 'true',
        LEITBILD_SURFACE_PREVIEW_ALLOWED_HOSTS: 'leitbild.test',
      }, async () => {
        const write = await callRoute<{
          readonly ok: boolean
          readonly replayed: boolean
          readonly revisionToken: string
        }>(
          registry,
          '/api/control-instances/preview-live/process-surface-preview',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemId,
              surfaceId: 'unit-overview',
              designLibraryId: 'ops-library-a',
              idempotencyKey: 'preview-live-key',
              surface: previewPayload,
            }),
          },
        )
        expect(write.status).toBe(200)
        expect(write.body.ok).toBe(true)
        expect(write.body.replayed).toBe(false)

        const replay = await callRoute<{
          readonly ok: boolean
          readonly replayed: boolean
        }>(
          registry,
          '/api/control-instances/preview-live/process-surface-preview',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemId,
              surfaceId: 'unit-overview',
              designLibraryId: 'ops-library-a',
              idempotencyKey: 'preview-live-key',
              surface: previewPayload,
            }),
          },
        )
        expect(replay.status).toBe(200)
        expect(replay.body.replayed).toBe(true)

        const conflict = await callRoute<{ readonly error: { readonly code: string } }>(
          registry,
          '/api/control-instances/preview-live/process-surface-preview',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemId,
              surfaceId: 'unit-overview',
              designLibraryId: 'ops-library-a',
              idempotencyKey: 'preview-live-key',
              surface: { ...previewPayload, title: 'Conflict Payload' },
            }),
          },
        )
        expect(conflict.status).toBe(409)
        expect(conflict.body.error.code).toBe('idempotency_conflict')

        const readPreview = await callRoute<{
          readonly response: {
            readonly ok: boolean
            readonly result?: {
              readonly surface?: {
                readonly title: string
              }
            }
          }
        }>(
          registry,
          '/api/control-instances/preview-live/queries',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              packId: 'process-plant',
              kind: 'process-plant.surface.read',
              payload: {
                systemId,
                surfaceId: 'unit-overview',
                designLibraryId: 'ops-library-a',
              },
            }),
          },
        )
        expect(readPreview.status).toBe(200)
        expect(readPreview.body.response.ok).toBe(true)
        expect(readPreview.body.response.result?.surface?.title).toBe('Unit Overview (Preview API Test)')

        const surfaceSnapshot = await callRoute<{
          readonly response: {
            readonly ok: boolean
            readonly result?: {
              readonly values?: ReadonlyArray<{
                readonly path: string
                readonly value: unknown
              }>
            }
          }
        }>(
          registry,
          '/api/control-instances/preview-live/queries',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              packId: 'process-plant',
              kind: 'process-plant.surface.snapshot',
              payload: {
                systemId,
                surfaceId: 'unit-overview',
                designLibraryId: 'ops-library-a',
              },
            }),
          },
        )
        const firstValue = surfaceSnapshot.body.response.result?.values?.[0]
        if (!firstValue) throw new Error('missing surface snapshot value')

        const variablesRead = await callRoute<{
          readonly response: {
            readonly ok: boolean
            readonly result?: {
              readonly variables?: ReadonlyArray<{
                readonly path: string
                readonly value: unknown
                readonly writable: boolean
              }>
            }
          }
        }>(
          registry,
          '/api/control-instances/preview-live/queries',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              packId: 'process-plant',
              kind: 'process-plant.variables.read',
              payload: {
                systemId,
                paths: [firstValue.path],
              },
            }),
          },
        )
        const variable = variablesRead.body.response.result?.variables?.[0]
        if (!variable) throw new Error('missing variable read result')
        expect(variable.value).toEqual(firstValue.value)

        const clear = await callRoute<{
          readonly ok: boolean
          readonly cleared: boolean
        }>(
          registry,
          '/api/control-instances/preview-live/process-surface-preview',
          {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemId,
              surfaceId: 'unit-overview',
              designLibraryId: 'ops-library-a',
            }),
          },
        )
        expect(clear.status).toBe(200)
        expect(clear.body.cleared).toBe(true)
      })
    } finally {
      await registry.close('preview-live' as ControlInstanceId)
    }
  })

  test('rejects oversized preview payloads', async () => {
    const registry = await createProcessPlantTestRegistry()
    try {
      await callRoute(
        registry,
        '/api/control-instances/preview-oversize',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'halden-process-plant-demo' }),
        },
      )
      await withTemporaryEnv({
        LEITBILD_ENABLE_SURFACE_PREVIEW_PUSH: 'true',
        LEITBILD_SURFACE_PREVIEW_ALLOWED_HOSTS: 'leitbild.test',
        LEITBILD_SURFACE_PREVIEW_MAX_BODY_BYTES: '128',
      }, async () => {
        const oversized = await callRoute<{ readonly error: { readonly code: string; readonly message: string } }>(
          registry,
          '/api/control-instances/preview-oversize/process-surface-preview',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemId: 'unit-1',
              surfaceId: 'unit-overview',
              designLibraryId: 'ops-library-a',
              surface: loadPreviewSurfacePayload(),
            }),
          },
        )
        expect(oversized.status).toBe(413)
        expect(oversized.body.error.code).toBe('request_too_large')
        expect(oversized.body.error.message).toContain('request body too large')
      })
    } finally {
      await registry.close('preview-oversize' as ControlInstanceId)
    }
  })
})
