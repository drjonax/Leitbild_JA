import {
  buildNormalizedSurfaceFromDocument,
  parseLbName,
  type PenpotDesignDocument,
  type PenpotShapeNode,
  type SurfaceTemplateCatalog,
} from '@leitbild-penpot'
import catalogFile from '../public/catalog.json'

declare const penpot: {
  readonly theme: 'light' | 'dark'
  selection: unknown[]
  readonly ui: {
    open: (title: string, path?: string) => void
    onMessage: (handler: (message: unknown) => void) => void
    sendMessage: (message: unknown) => void
  }
  readonly root: { readonly children?: unknown[] }
}

interface PluginMessage {
  readonly type: 'inspect-selection' | 'annotate-selection' | 'validate-surface' | 'export-surface' | 'push-live-preview' | 'clear-live-preview'
  readonly value?: string
  readonly baseUrl?: string
  readonly controlInstanceId?: string
  readonly systemId?: string
  readonly surfaceId?: string
  readonly designLibraryId?: string
  readonly idempotencyKey?: string
  readonly pushTargetMode?: 'current-surface' | 'design-preview-surface'
}

type BuiltNormalizedSurface = NonNullable<ReturnType<typeof buildNormalizedSurfaceFromDocument>['surface']>

const uiMessageSource = 'leitbild-penpot-ui'
const pluginMessageSource = 'leitbild-penpot-plugin'
const maxAnnotationLength = 512

interface NamedShape {
  readonly id: string
  name: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly children?: unknown[]
}

const shapeFromUnknown = (value: unknown): NamedShape | null => {
  if (typeof value !== 'object' || value === null) return null
  const shape = value as Record<string, unknown>
  if (typeof shape.id !== 'string' || typeof shape.name !== 'string') return null
  if (typeof shape.x !== 'number' || typeof shape.y !== 'number' || typeof shape.width !== 'number' || typeof shape.height !== 'number') return null
  return shape as unknown as NamedShape
}

const selectedShape = (): NamedShape | null =>
  shapeFromUnknown(penpot.selection[0])

const toDocumentNode = (shape: NamedShape): PenpotShapeNode => ({
  id: shape.id,
  name: shape.name,
  x: shape.x,
  y: shape.y,
  width: shape.width,
  height: shape.height,
  children: (shape.children ?? [])
    .map(child => shapeFromUnknown(child))
    .filter((child): child is NamedShape => child !== null)
    .map(toDocumentNode),
})

const selectionAsDocument = (): PenpotDesignDocument | null => {
  const selected = selectedShape()
  if (!selected) return null
  const parsed = parseLbName(selected.name)
  if (!parsed || parsed.kind !== 'surface') return null
  return { roots: [toDocumentNode(selected)] }
}

const readCatalog = (): SurfaceTemplateCatalog => {
  const catalog = catalogFile as { readonly templates?: SurfaceTemplateCatalog }
  const templates = catalog.templates
  if (!templates || !Array.isArray(templates.surfaces)) {
    throw new Error('plugin catalog is missing templates.surfaces')
  }
  return templates
}

const unwrapMessage = (message: unknown): Record<string, unknown> | null => {
  if (typeof message !== 'object' || message === null) return null
  const direct = message as Record<string, unknown>
  if ('pluginMessage' in direct) {
    const nested = direct.pluginMessage
    if (typeof nested !== 'object' || nested === null) return null
    return nested as Record<string, unknown>
  }
  return direct
}

const optionalTrimmedString = (record: Record<string, unknown>, key: string): string | undefined => {
  const value = record[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`${key} must be a string`)
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

const messageFromUnknown = (message: unknown): PluginMessage | null => {
  const asRecord = unwrapMessage(message)
  if (!asRecord) return null
  // Accept both tagged and plain Penpot UI messages for compatibility.
  if (asRecord.source !== undefined && asRecord.source !== uiMessageSource) return null
  const type = asRecord.type
  if (
    type !== 'inspect-selection'
    && type !== 'annotate-selection'
    && type !== 'validate-surface'
    && type !== 'export-surface'
    && type !== 'push-live-preview'
    && type !== 'clear-live-preview'
  ) return null
  const value = asRecord.value
  if (value !== undefined && typeof value !== 'string') return null
  if (typeof value === 'string' && value.length > maxAnnotationLength) {
    throw new Error(`annotation value too long (max ${maxAnnotationLength} chars)`)
  }
  const parsed: PluginMessage = typeof value === 'string' ? { type, value } : { type }
  const baseUrl = optionalTrimmedString(asRecord, 'baseUrl')
  const controlInstanceId = optionalTrimmedString(asRecord, 'controlInstanceId')
  const systemId = optionalTrimmedString(asRecord, 'systemId')
  const surfaceId = optionalTrimmedString(asRecord, 'surfaceId')
  const designLibraryId = optionalTrimmedString(asRecord, 'designLibraryId')
  const idempotencyKey = optionalTrimmedString(asRecord, 'idempotencyKey')
  const pushTargetMode = optionalTrimmedString(asRecord, 'pushTargetMode')
  return {
    ...parsed,
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(controlInstanceId === undefined ? {} : { controlInstanceId }),
    ...(systemId === undefined ? {} : { systemId }),
    ...(surfaceId === undefined ? {} : { surfaceId }),
    ...(designLibraryId === undefined ? {} : { designLibraryId }),
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    ...(pushTargetMode === 'current-surface' || pushTargetMode === 'design-preview-surface'
      ? { pushTargetMode }
      : {}),
  }
}

const sendStatus = (payload: unknown): void => {
  penpot.ui.sendMessage(payload)
  penpot.ui.sendMessage({
    source: pluginMessageSource,
    payload,
  })
}

const inspectSelection = (): void => {
  const selected = selectedShape()
  if (!selected) {
    sendStatus({ type: 'status', level: 'warning', message: 'Select one shape first.' })
    return
  }
  try {
    sendStatus({
      type: 'selection',
      shapeId: selected.id,
      shapeName: selected.name,
      parsed: parseLbName(selected.name),
    })
  } catch (error) {
    sendStatus({
      type: 'status',
      level: 'error',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

const annotateSelection = (value: string | undefined): void => {
  const selected = selectedShape()
  if (!selected) {
    sendStatus({ type: 'status', level: 'warning', message: 'Select one shape first.' })
    return
  }
  if (!value || value.length === 0) {
    sendStatus({ type: 'status', level: 'warning', message: 'Annotation value is required.' })
    return
  }
  try {
    parseLbName(value)
    selected.name = value
    sendStatus({ type: 'status', level: 'info', message: `Updated shape ${selected.id}` })
    inspectSelection()
  } catch (error) {
    sendStatus({
      type: 'status',
      level: 'error',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

const validateOrExport = (exportMode: boolean): void => {
  const document = selectionAsDocument()
  if (!document) {
    sendStatus({ type: 'status', level: 'warning', message: 'Select the LB|surface|... root frame first.' })
    return
  }
  const result = buildNormalizedSurfaceFromDocument({
    document,
    catalog: readCatalog(),
  })
  if (result.surface === undefined) {
    sendStatus({ type: 'validation', ok: false, issues: result.issues })
    return
  }
  sendStatus({ type: 'validation', ok: true, issues: result.issues, surface: result.surface })
  if (exportMode) {
    sendStatus({
      type: 'export-ready',
      filename: `${result.surface.id}.${result.surface.designLibraryVersion}.json`,
      surface: result.surface,
    })
  }
}

const validateAndBuildSurface = (): {
  readonly ok: true
  readonly surface: BuiltNormalizedSurface
} | {
  readonly ok: false
} => {
  const document = selectionAsDocument()
  if (!document) {
    sendStatus({ type: 'status', level: 'warning', message: 'Select the LB|surface|... root frame first.' })
    return { ok: false }
  }
  const result = buildNormalizedSurfaceFromDocument({
    document,
    catalog: readCatalog(),
  })
  if (result.surface === undefined) {
    sendStatus({ type: 'validation', ok: false, issues: result.issues })
    return { ok: false }
  }
  sendStatus({ type: 'validation', ok: true, issues: result.issues, surface: result.surface })
  return { ok: true, surface: result.surface }
}

const previewEndpointFor = (baseUrl: string, controlInstanceId: string): string =>
  `${baseUrl.replace(/\/+$/, '')}/api/control-instances/${encodeURIComponent(controlInstanceId)}/process-surface-preview`

const pushLivePreview = async (message: PluginMessage): Promise<void> => {
  const baseUrl = message.baseUrl
  const controlInstanceId = message.controlInstanceId
  const systemId = message.systemId
  if (!baseUrl || !controlInstanceId || !systemId) {
    const missing = [
      !baseUrl ? 'baseUrl' : null,
      !controlInstanceId ? 'controlInstanceId' : null,
      !systemId ? 'systemId' : null,
    ].filter((value): value is string => value !== null)
    sendStatus({
      type: 'status',
      level: 'warning',
      message: `Push requires ${missing.join(', ')}. Use "Discover from Leitbild" or fill manually.`,
    })
    return
  }
  const built = validateAndBuildSurface()
  if (!built.ok) return
  const surface = built.surface
  const targetMode = message.pushTargetMode ?? 'design-preview-surface'
  const surfaceId = targetMode === 'design-preview-surface'
    ? 'design-preview'
    : (message.surfaceId ?? surface.id)
  const designLibraryId = message.designLibraryId ?? surface.designLibraryId
  if (targetMode === 'current-surface' && surface.id !== surfaceId) {
    sendStatus({ type: 'status', level: 'error', message: `Surface id mismatch: selected=${surface.id} configured=${surfaceId}` })
    return
  }
  if (targetMode === 'current-surface' && surface.designLibraryId !== designLibraryId) {
    sendStatus({ type: 'status', level: 'error', message: `Design library mismatch: selected=${surface.designLibraryId} configured=${designLibraryId}` })
    return
  }
  const targetSurface = targetMode === 'design-preview-surface'
    ? {
        ...surface,
        id: surfaceId,
        designLibraryId,
        title: `${surface.title} (Design Preview)`,
      }
    : surface
  const response = await fetch(previewEndpointFor(baseUrl, controlInstanceId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemId,
      surfaceId,
      designLibraryId,
      surface: targetSurface,
      ...(message.idempotencyKey === undefined ? {} : { idempotencyKey: message.idempotencyKey }),
    }),
  })
  const responseBody = await response.json().catch(() => null)
  if (!response.ok) {
    sendStatus({
      type: 'push-live-preview',
      ok: false,
      status: response.status,
      error: responseBody,
    })
    return
  }
  sendStatus({
    type: 'push-live-preview',
    ok: true,
    status: response.status,
    response: responseBody,
  })
}

const clearLivePreview = async (message: PluginMessage): Promise<void> => {
  const baseUrl = message.baseUrl
  const controlInstanceId = message.controlInstanceId
  const systemId = message.systemId
  const targetMode = message.pushTargetMode ?? 'design-preview-surface'
  const surfaceId = targetMode === 'design-preview-surface' ? 'design-preview' : message.surfaceId
  if (!baseUrl || !controlInstanceId || !systemId || !surfaceId) {
    sendStatus({ type: 'status', level: 'warning', message: 'Clear requires baseUrl, controlInstanceId, systemId, and surfaceId.' })
    return
  }
  const response = await fetch(previewEndpointFor(baseUrl, controlInstanceId), {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemId,
      surfaceId,
      ...(message.designLibraryId === undefined ? {} : { designLibraryId: message.designLibraryId }),
    }),
  })
  const responseBody = await response.json().catch(() => null)
  if (!response.ok) {
    sendStatus({
      type: 'clear-live-preview',
      ok: false,
      status: response.status,
      error: responseBody,
    })
    return
  }
  sendStatus({
    type: 'clear-live-preview',
    ok: true,
    status: response.status,
    response: responseBody,
  })
}

penpot.ui.open('Leitbild Process Surface', '/index.html')
sendStatus({ type: 'status', level: 'info', message: 'Plugin connected.' })

penpot.ui.onMessage((message: unknown) => {
  try {
    const parsed = messageFromUnknown(message)
    if (!parsed) return
    if (parsed.type === 'inspect-selection') {
      inspectSelection()
      return
    }
    if (parsed.type === 'annotate-selection') {
      annotateSelection(parsed.value)
      return
    }
    if (parsed.type === 'validate-surface') {
      validateOrExport(false)
      return
    }
    if (parsed.type === 'export-surface') {
      validateOrExport(true)
      return
    }
    if (parsed.type === 'push-live-preview') {
      void pushLivePreview(parsed).catch(error => {
        sendStatus({
          type: 'status',
          level: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
      })
      return
    }
    void clearLivePreview(parsed).catch(error => {
      sendStatus({
        type: 'status',
        level: 'error',
        message: error instanceof Error ? error.message : String(error),
      })
    })
  } catch (error) {
    sendStatus({
      type: 'status',
      level: 'error',
      message: error instanceof Error ? error.message : String(error),
    })
  }
})
