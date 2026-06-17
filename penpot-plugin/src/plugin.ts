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
  readonly type: 'inspect-selection' | 'annotate-selection' | 'validate-surface' | 'export-surface'
  readonly value?: string
}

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

const messageFromUnknown = (message: unknown): PluginMessage | null => {
  const asRecord = unwrapMessage(message)
  if (!asRecord) return null
  // Accept both tagged and plain Penpot UI messages for compatibility.
  if (asRecord.source !== undefined && asRecord.source !== uiMessageSource) return null
  const type = asRecord.type
  if (type !== 'inspect-selection' && type !== 'annotate-selection' && type !== 'validate-surface' && type !== 'export-surface') return null
  const value = asRecord.value
  if (value !== undefined && typeof value !== 'string') return null
  if (typeof value === 'string' && value.length > maxAnnotationLength) {
    throw new Error(`annotation value too long (max ${maxAnnotationLength} chars)`)
  }
  return typeof value === 'string' ? { type, value } : { type }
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
    validateOrExport(true)
  } catch (error) {
    sendStatus({
      type: 'status',
      level: 'error',
      message: error instanceof Error ? error.message : String(error),
    })
  }
})
