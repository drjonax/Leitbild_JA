import { z } from 'zod'
import { actorIdSchema, clientIdSchema, commandEnvelopeSchema, controlInstanceIdSchema, interactionEndpointSchema, interactionSignalSchema, nowIso, objectIdSchema, simulationClockUpdateSchema, type CommandEnvelope, type ControlInstanceId, type InteractionSignal } from '../model/index.ts'
import type { Actor } from '../control-instances/actors.ts'
import type { PackQueryRequest } from '../packs/protocol.ts'
import type { ControlInstanceRegistry } from '../control-instances/registry.ts'
import type { ControlInstanceRuntime } from '../control-instances/runtime.ts'
import { apiError, json, readJson, readJsonLimited, RequestBodyTooLargeError } from './responses.ts'
import {
  commandIdempotencyConfigFromEnv,
  commandIdempotencyStoreForRuntime,
  issueCommandWithIdempotency,
} from './command-idempotency.ts'
import {
  clearControlInstancePreviewOverrides,
  clearProcessSurfacePreviewOverride,
  processSurfacePreviewOverridesConfigFromEnv,
  setProcessSurfacePreviewOverride,
  type ProcessSurfacePreviewOverrideKey,
} from '../../packs/process-plant/surfaces/design-sources/preview-overrides.ts'
import { normalizePenpotDesignSource } from '../../packs/process-plant/surfaces/design-sources/penpot-adapter.ts'
import { processSurfaceDesignLibraryIds } from '../../packs/process-plant/surfaces/design-sources/design-libraries.ts'

export interface ControlInstanceRouteConfig {
  readonly registry: ControlInstanceRegistry
  readonly websocketClients?: ReadonlyArray<{
    readonly id: ControlInstanceId
    readonly websocketClientCount: number
  }>
}

const commandRequestSchema = z.object({
  actorId: actorIdSchema.default('actor:operator'),
  clientId: clientIdSchema.optional(),
  idempotencyKey: z.string().min(1).max(256).optional(),
  kind: z.string().min(1),
  targetObjectIds: z.array(objectIdSchema),
  payload: z.unknown(),
  expectedRevision: z.number().int().nonnegative().optional(),
})

const createControlInstanceRequestSchema = z.object({
  id: controlInstanceIdSchema.optional(),
  scenarioId: z.string().min(1).optional(),
})

const signalRequestSchema = z.object({
  actorId: actorIdSchema.default('actor:operator'),
  clientId: clientIdSchema.optional(),
  source: interactionEndpointSchema.optional(),
  type: z.string().min(1),
  targetObjectIds: z.array(objectIdSchema).optional(),
  targets: z.array(interactionEndpointSchema).optional(),
  payload: z.unknown(),
  severity: z.enum(['info', 'notice', 'warning', 'critical']).optional(),
  correlationId: z.string().min(1).optional(),
  causationId: z.string().min(1).optional(),
  ttlMs: z.number().finite().positive().optional(),
})

const packQueryRequestSchema = z.object({
  packId: z.string().min(1),
  kind: z.string().min(1),
  payload: z.unknown(),
})

const processSurfacePreviewWriteRequestSchema = z.object({
  systemId: z.string().min(1),
  surfaceId: z.string().min(1),
  designLibraryId: z.string().min(1).optional(),
  surface: z.unknown(),
  idempotencyKey: z.string().min(1).max(256).optional(),
})

const processSurfacePreviewClearRequestSchema = z.object({
  systemId: z.string().min(1),
  surfaceId: z.string().min(1),
  designLibraryId: z.string().min(1).optional(),
})

const parseBooleanEnv = (value: string | undefined): boolean =>
  value === 'true'

const parsePositiveIntegerEnv = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value.trim() === '') return fallback
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

const previewRoutesEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  parseBooleanEnv(env.LEITBILD_ENABLE_SURFACE_PREVIEW_PUSH)

const previewMaxBodyBytes = (env: Record<string, string | undefined> = process.env): number =>
  parsePositiveIntegerEnv(env.LEITBILD_SURFACE_PREVIEW_MAX_BODY_BYTES, 500_000)

const previewAllowUnknownLibraries = (env: Record<string, string | undefined> = process.env): boolean =>
  parseBooleanEnv(env.LEITBILD_PREVIEW_ALLOW_UNKNOWN_LIBRARIES)

const previewAllowedHosts = (env: Record<string, string | undefined> = process.env): ReadonlySet<string> =>
  new Set((env.LEITBILD_SURFACE_PREVIEW_ALLOWED_HOSTS ?? '')
    .split(',')
    .map(value => value.trim().toLowerCase())
    .filter(value => value.length > 0))

const localPreviewHostnames = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
])

const isPreviewHostAllowed = (config: {
  readonly req: Request
  readonly url: URL
  readonly env?: Record<string, string | undefined>
}): boolean => {
  const allowedHosts = previewAllowedHosts(config.env)
  const requestHost = config.url.hostname.toLowerCase()
  if (localPreviewHostnames.has(requestHost) || allowedHosts.has(requestHost)) return true
  const originHeader = config.req.headers.get('origin')
  if (!originHeader) return false
  try {
    const originHost = new URL(originHeader).hostname.toLowerCase()
    return localPreviewHostnames.has(originHost) || allowedHosts.has(originHost)
  } catch {
    return false
  }
}

const structuredPreviewAudit = (record: {
  readonly level: 'info' | 'warn'
  readonly action: 'set' | 'clear'
  readonly controlInstanceId: ControlInstanceId
  readonly systemId?: string
  readonly surfaceId?: string
  readonly designLibraryId?: string
  readonly result: string
  readonly reason?: string
}): void => {
  const message = JSON.stringify({
    scope: 'process-surface-preview',
    ...record,
    at: nowIso(),
  })
  if (record.level === 'warn') {
    console.warn(message)
    return
  }
  console.info(message)
}

const buildActor = (actorId: Actor['id']): Actor => ({
  id: actorId,
  label: actorId,
  role: 'operator',
})

const buildCommand = (controlInstanceId: ControlInstanceId, raw: unknown): CommandEnvelope => {
  const parsed = commandRequestSchema.parse(raw)
  const candidate = {
    id: `command:${crypto.randomUUID()}`,
    controlInstanceId,
    actorId: parsed.actorId,
    ...(parsed.clientId === undefined ? {} : { clientId: parsed.clientId }),
    ...(parsed.idempotencyKey === undefined ? {} : { idempotencyKey: parsed.idempotencyKey }),
    kind: parsed.kind,
    targetObjectIds: parsed.targetObjectIds,
    payload: parsed.payload,
    issuedAt: nowIso(),
    ...(parsed.expectedRevision === undefined ? {} : { expectedRevision: parsed.expectedRevision }),
  }
  return commandEnvelopeSchema.parse(candidate) as CommandEnvelope
}

const buildSignal = (controlInstanceId: ControlInstanceId, raw: unknown): {
  readonly signal: InteractionSignal
  readonly actor: Actor
} => {
  const parsed = signalRequestSchema.parse(raw)
  const targets = parsed.targets ?? parsed.targetObjectIds?.map(objectId => ({ kind: 'object' as const, id: objectId })) ?? []
  const signal = interactionSignalSchema.parse({
    id: `signal:${crypto.randomUUID()}`,
    controlInstanceId,
    at: nowIso(),
    source: parsed.source ?? (parsed.clientId
      ? { kind: 'client', id: parsed.clientId }
      : { kind: 'actor', id: parsed.actorId }),
    targets,
    type: parsed.type,
    payload: parsed.payload,
    ...(parsed.severity === undefined ? {} : { severity: parsed.severity }),
    ...(parsed.correlationId === undefined ? {} : { correlationId: parsed.correlationId }),
    ...(parsed.causationId === undefined ? {} : { causationId: parsed.causationId }),
    ...(parsed.ttlMs === undefined ? {} : { ttlMs: parsed.ttlMs }),
  }) as InteractionSignal
  return { signal, actor: buildActor(parsed.actorId) }
}

const buildPackQuery = (raw: unknown): PackQueryRequest => {
  const parsed = packQueryRequestSchema.parse(raw)
  return {
    packId: parsed.packId,
    kind: parsed.kind,
    payload: parsed.payload,
  }
}

const controlInstanceResponse = (
  registry: ControlInstanceRegistry,
  runtime: ControlInstanceRuntime,
): {
  readonly id: typeof runtime.id
  readonly snapshot: ReturnType<ControlInstanceRuntime['snapshot']>
  readonly scenario?: NonNullable<ReturnType<ControlInstanceRegistry['scenario']>>
} => {
  const snapshot = runtime.snapshot()
  const scenarioId = snapshot.scenario?.scenarioId
  const scenario = scenarioId === undefined ? undefined : registry.scenario(scenarioId)
  return {
    id: runtime.id,
    snapshot,
    ...(scenario === undefined ? {} : { scenario }),
  }
}

const handleControlInstanceApiInner = async (
  req: Request,
  url: URL,
  config: ControlInstanceRouteConfig,
): Promise<Response | null> => {
  if (url.pathname === '/api/scenarios' && req.method === 'GET') {
    return json({
      scenarios: config.registry.scenarios().map(scenario => ({
        id: scenario.id,
        title: scenario.title,
        description: scenario.description,
        missionId: scenario.missionId,
      })),
      defaultScenarioId: config.registry.defaultScenarioId(),
    })
  }

  const scenarioMatch = url.pathname.match(/^\/api\/scenarios\/([^/]+)$/)
  if (scenarioMatch && req.method === 'GET') {
    const scenarioId = decodeURIComponent(scenarioMatch[1] ?? '')
    const scenario = config.registry.scenario(scenarioId)
    if (!scenario) return apiError(404, 'scenario_not_found', 'scenario not found')
    return json({ scenario })
  }

  if (url.pathname === '/api/control-instances' && req.method === 'GET') {
    const websocketClientCountById = new Map(
      (config.websocketClients ?? []).map(item => [item.id, item.websocketClientCount]),
    )
    return json({
      controlInstances: (await config.registry.listKnown()).map(summary => ({
        ...summary,
        websocketClientCount: websocketClientCountById.get(summary.id) ?? 0,
      })),
    })
  }

  if (url.pathname === '/api/control-instances' && req.method === 'POST') {
    const raw = await readJson(req)
    const parsed = createControlInstanceRequestSchema.parse(raw)
    if (parsed.scenarioId !== undefined && !config.registry.scenario(parsed.scenarioId)) {
      return apiError(404, 'scenario_not_found', 'scenario not found')
    }
    const runtime = await config.registry.create({
      ...(parsed.id === undefined ? {} : { id: parsed.id }),
      ...(parsed.scenarioId === undefined ? {} : { scenarioId: parsed.scenarioId }),
    })
    return json(controlInstanceResponse(config.registry, runtime), { status: 201 })
  }

  const controlInstanceMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)$/)
  if (controlInstanceMatch && req.method === 'GET') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(controlInstanceMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    return json(controlInstanceResponse(config.registry, runtime))
  }

  if (controlInstanceMatch && req.method === 'DELETE') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(controlInstanceMatch[1] ?? ''))
    const websocketClientCount = config.websocketClients?.find(item => item.id === controlInstanceId)?.websocketClientCount ?? 0
    if (websocketClientCount > 0) {
      return apiError(409, 'control_instance_has_users', 'control instance has connected users')
    }
    const deleted = await config.registry.delete(controlInstanceId)
    if (!deleted) return apiError(404, 'control_instance_not_found', 'control instance not found')
    const clearedPreviewOverrides = clearControlInstancePreviewOverrides(controlInstanceId)
    if (clearedPreviewOverrides > 0) {
      structuredPreviewAudit({
        level: 'info',
        action: 'clear',
        controlInstanceId,
        result: 'control_instance_deleted',
      })
    }
    return json({ id: controlInstanceId, deleted: true })
  }

  if (controlInstanceMatch && req.method === 'POST') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(controlInstanceMatch[1] ?? ''))
    const raw = await readJson(req)
    const parsed = createControlInstanceRequestSchema.omit({ id: true }).parse(raw)
    if (parsed.scenarioId !== undefined && !config.registry.scenario(parsed.scenarioId)) {
      return apiError(404, 'scenario_not_found', 'scenario not found')
    }
    const runtime = await config.registry.ensure(controlInstanceId, {
      ...(parsed.scenarioId === undefined ? {} : { scenarioId: parsed.scenarioId }),
    })
    return json(controlInstanceResponse(config.registry, runtime))
  }

  const snapshotMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/snapshot$/)
  if (snapshotMatch && req.method === 'GET') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(snapshotMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    return json(controlInstanceResponse(config.registry, runtime))
  }

  const capabilitiesMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/capabilities$/)
  if (capabilitiesMatch && req.method === 'GET') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(capabilitiesMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    return json(runtime.capabilities())
  }

  const resetMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/reset$/)
  if (resetMatch && req.method === 'POST') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(resetMatch[1] ?? ''))
    const raw = await readJson(req)
    const parsed = createControlInstanceRequestSchema.omit({ id: true }).parse(raw)
    if (parsed.scenarioId !== undefined && !config.registry.scenario(parsed.scenarioId)) {
      return apiError(404, 'scenario_not_found', 'scenario not found')
    }
    const runtime = await config.registry.reset(controlInstanceId, {
      ...(parsed.scenarioId === undefined ? {} : { scenarioId: parsed.scenarioId }),
    })
    const clearedPreviewOverrides = clearControlInstancePreviewOverrides(controlInstanceId)
    if (clearedPreviewOverrides > 0) {
      structuredPreviewAudit({
        level: 'info',
        action: 'clear',
        controlInstanceId,
        result: 'control_instance_reset',
      })
    }
    return json(controlInstanceResponse(config.registry, runtime))
  }

  const processSurfacePreviewMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/process-surface-preview$/)
  if (processSurfacePreviewMatch && req.method === 'POST') {
    if (!previewRoutesEnabled()) {
      return apiError(404, 'preview_not_enabled', 'process surface preview routes are disabled')
    }
    if (!isPreviewHostAllowed({ req, url })) {
      return apiError(403, 'preview_origin_not_allowed', 'preview writes are restricted to allowed hosts')
    }
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(processSurfacePreviewMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    const raw = await readJsonLimited(req, previewMaxBodyBytes())
    const parsed = processSurfacePreviewWriteRequestSchema.parse(raw)
    const designLibraryId = parsed.designLibraryId ?? 'ops-library-a'
    if (!previewAllowUnknownLibraries() && !processSurfaceDesignLibraryIds.some(candidate => candidate === designLibraryId)) {
      return apiError(400, 'invalid_request', `unsupported preview design library: ${designLibraryId}`)
    }
    const normalized = normalizePenpotDesignSource(parsed.surface)
    if (normalized.id !== parsed.surfaceId) {
      return apiError(400, 'invalid_request', `preview surface id mismatch: payload=${normalized.id} request=${parsed.surfaceId}`)
    }
    if (normalized.designLibraryId !== designLibraryId) {
      return apiError(400, 'invalid_request', `preview design library mismatch: payload=${normalized.designLibraryId} request=${designLibraryId}`)
    }
    const result = setProcessSurfacePreviewOverride({
      key: {
        controlInstanceId,
        systemId: parsed.systemId,
        surfaceId: parsed.surfaceId,
        designLibraryId,
      },
      normalizedSurface: normalized,
      ...(parsed.idempotencyKey === undefined ? {} : { idempotencyKey: parsed.idempotencyKey }),
      limits: processSurfacePreviewOverridesConfigFromEnv(),
    })
    if (result.kind === 'conflict') {
      structuredPreviewAudit({
        level: 'warn',
        action: 'set',
        controlInstanceId,
        systemId: parsed.systemId,
        surfaceId: parsed.surfaceId,
        designLibraryId,
        result: 'conflict',
        reason: result.message,
      })
      return apiError(409, 'idempotency_conflict', result.message)
    }
    if (result.kind === 'rejected') {
      structuredPreviewAudit({
        level: 'warn',
        action: 'set',
        controlInstanceId,
        systemId: parsed.systemId,
        surfaceId: parsed.surfaceId,
        designLibraryId,
        result: result.code,
        reason: result.message,
      })
      return apiError(429, result.code, result.message)
    }
    structuredPreviewAudit({
      level: 'info',
      action: 'set',
      controlInstanceId,
      systemId: parsed.systemId,
      surfaceId: parsed.surfaceId,
      designLibraryId,
      result: result.kind,
    })
    return json({
      ok: true,
      replayed: result.kind === 'replayed',
      revisionToken: result.entry.revisionToken,
      updatedAt: result.entry.updatedAt,
      expiresAt: new Date(result.entry.expiresAtMs).toISOString(),
    })
  }

  if (processSurfacePreviewMatch && req.method === 'DELETE') {
    if (!previewRoutesEnabled()) {
      return apiError(404, 'preview_not_enabled', 'process surface preview routes are disabled')
    }
    if (!isPreviewHostAllowed({ req, url })) {
      return apiError(403, 'preview_origin_not_allowed', 'preview writes are restricted to allowed hosts')
    }
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(processSurfacePreviewMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    const raw = await readJsonLimited(req, previewMaxBodyBytes())
    const parsed = processSurfacePreviewClearRequestSchema.parse(raw)
    const designLibraryId = parsed.designLibraryId ?? 'ops-library-a'
    const key: ProcessSurfacePreviewOverrideKey = {
      controlInstanceId,
      systemId: parsed.systemId,
      surfaceId: parsed.surfaceId,
      designLibraryId,
    }
    const cleared = clearProcessSurfacePreviewOverride({ key })
    structuredPreviewAudit({
      level: 'info',
      action: 'clear',
      controlInstanceId,
      systemId: parsed.systemId,
      surfaceId: parsed.surfaceId,
      designLibraryId,
      result: cleared ? 'cleared' : 'missing',
    })
    return json({
      ok: true,
      cleared,
    })
  }

  const objectsMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/objects$/)
  if (objectsMatch && req.method === 'GET') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(objectsMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    return json({ objects: runtime.snapshot().objects })
  }

  const objectMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/objects\/([^/]+)$/)
  if (objectMatch && req.method === 'GET') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(objectMatch[1] ?? ''))
    const objectId = objectIdSchema.parse(decodeURIComponent(objectMatch[2] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    const object = runtime.snapshot().objects.find(candidate => candidate.id === objectId)
    if (!object) return apiError(404, 'object_not_found', 'object not found')
    return json({ object })
  }

  const eventsMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/events$/)
  if (eventsMatch && req.method === 'GET') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(eventsMatch[1] ?? ''))
    const afterSeqParam = url.searchParams.get('afterSeq')
    const afterSeq = afterSeqParam === null ? undefined : z.coerce.number().int().nonnegative().parse(afterSeqParam)
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    const events = runtime.events(afterSeq === undefined ? {} : { afterSeq })
    return json({ events, nextSeq: events.at(-1)?.seq ?? afterSeq ?? 0 })
  }

  const queryMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/queries$/)
  if (queryMatch && req.method === 'POST') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(queryMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    const raw = await readJson(req)
    const query = buildPackQuery(raw)
    const response = await runtime.queryPack(query)
    return json({ response }, { status: response.ok ? 200 : 400 })
  }

  const clockMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/clock$/)
  if (clockMatch && req.method === 'POST') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(clockMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    const raw = await readJson(req)
    const parsed = simulationClockUpdateSchema.parse(raw)
    const update = {
      ...(parsed.paused === undefined ? {} : { paused: parsed.paused }),
      ...(parsed.speed === undefined ? {} : { speed: parsed.speed }),
      ...(parsed.currentTime === undefined ? {} : { currentTime: parsed.currentTime }),
    }
    const clock = await runtime.setClock(update)
    return json({ clock })
  }

  const commandMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/commands$/)
  if (commandMatch && req.method === 'POST') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(commandMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    const raw = await readJson(req)
    const command = buildCommand(controlInstanceId, raw)
    const actor = buildActor(command.actorId)
    const issued = await issueCommandWithIdempotency({
      store: commandIdempotencyStoreForRuntime(controlInstanceId),
      idempotency: commandIdempotencyConfigFromEnv(),
      actor,
      command,
      issue: runtime.issueCommand,
    })
    if (!issued.ok) return apiError(issued.status, issued.code, issued.message)
    const result = issued.result
    return json({ result })
  }

  const signalMatch = url.pathname.match(/^\/api\/control-instances\/([^/]+)\/signals$/)
  if (signalMatch && req.method === 'POST') {
    const controlInstanceId = controlInstanceIdSchema.parse(decodeURIComponent(signalMatch[1] ?? ''))
    const runtime = config.registry.get(controlInstanceId)
    if (!runtime) return apiError(404, 'control_instance_not_found', 'control instance not found')
    const raw = await readJson(req)
    const { signal, actor } = buildSignal(controlInstanceId, raw)
    await runtime.publishInteractionSignal(signal, { source: actor.id.startsWith('actor:ai') ? 'ai' : 'operator' })
    return json({ signal }, { status: 202 })
  }

  return null
}

export const handleControlInstanceApi = async (
  req: Request,
  url: URL,
  config: ControlInstanceRouteConfig,
): Promise<Response | null> => {
  try {
    return await handleControlInstanceApiInner(req, url, config)
  } catch (err) {
    if (err instanceof RequestBodyTooLargeError) return apiError(413, 'request_too_large', err.message)
    if (err instanceof SyntaxError) return apiError(400, 'invalid_json', err.message)
    if (err instanceof z.ZodError) return apiError(400, 'invalid_request', err.message)
    throw err
  }
}
