import type { ProcessSurfaceWidgetType } from '../model.ts'
import type { NormalizedDesignBinding, NormalizedDesignSurface } from '../design-sources/model.ts'
import { parseLbName } from './lb-name-parser.ts'
import type { PenpotDesignDocument, PenpotShapeNode, SurfaceBuildIssue } from './penpot-shape-model.ts'

export interface SurfaceWidgetTemplate {
  readonly id: string
  readonly label: string
  readonly region: string
  readonly role?: string
  readonly binds: ReadonlyArray<NormalizedDesignBinding>
}

export interface SurfacePathTemplate {
  readonly id: string
  readonly label?: string
  readonly service?: 'primary' | 'steam' | 'feedwater' | 'condensate' | 'electrical' | 'cooling' | 'support'
  readonly binds: ReadonlyArray<NormalizedDesignBinding>
}

export interface SurfaceTemplateCatalog {
  readonly surfaces: ReadonlyArray<{
    readonly id: string
    readonly title: string
    readonly description?: string
    readonly regions: ReadonlyArray<{
      readonly id: string
      readonly label: string
      readonly role: 'alarms' | 'heat-transfer' | 'primary-system' | 'secondary-system' | 'support-system' | 'unit-status'
      readonly order?: number
    }>
    readonly lenses: ReadonlyArray<{
      readonly id: string
      readonly label: string
      readonly description?: string
      readonly lens?: unknown
    }>
    readonly widgets: ReadonlyArray<SurfaceWidgetTemplate>
    readonly paths: ReadonlyArray<SurfacePathTemplate>
  }>
}

export interface BuildNormalizedSurfaceResult {
  readonly surface?: NormalizedDesignSurface
  readonly issues: ReadonlyArray<SurfaceBuildIssue>
}

const widgetTypeFor = (value: string): ProcessSurfaceWidgetType => {
  const allowed: ReadonlyArray<ProcessSurfaceWidgetType> = [
    'alarmStrip',
    'heatExchanger',
    'label',
    'numericReadout',
    'pump',
    'statusBanner',
    'trendMini',
    'valve',
    'vessel',
  ]
  if (!allowed.includes(value as ProcessSurfaceWidgetType)) {
    throw new Error(`unsupported widget type "${value}"`)
  }
  return value as ProcessSurfaceWidgetType
}

const stableById = <T extends { readonly id: string }>(items: ReadonlyArray<T>): ReadonlyArray<T> =>
  [...items].sort((left, right) => left.id.localeCompare(right.id))

const escaped = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const prefixPattern = (prefix: string): RegExp =>
  new RegExp(`^${escaped(prefix)}\\s*\\/\\s*`, 'i')

const hasLayerPrefix = (name: string, prefix: string): boolean =>
  prefixPattern(prefix).test(name)

const stripLayerPrefix = (name: string, prefix: string): string => {
  const stripped = name.replace(prefixPattern(prefix), '').trim()
  if (stripped.length === 0) throw new Error(`invalid ${prefix} layer name "${name}"`)
  return stripped
}

const childrenNamed = (shape: PenpotShapeNode, prefix: string): ReadonlyArray<PenpotShapeNode> =>
  shape.children.filter(child => hasLayerPrefix(child.name, prefix))

const portNameFor = (shape: PenpotShapeNode): string => stripLayerPrefix(shape.name, 'port')
const bindKeyFor = (shape: PenpotShapeNode): string => stripLayerPrefix(shape.name, 'bind')

const asPoint = (shape: PenpotShapeNode, parent: PenpotShapeNode): { readonly x: number; readonly y: number } => ({
  x: Number((shape.x - parent.x + shape.width / 2).toFixed(2)),
  y: Number((shape.y - parent.y + shape.height / 2).toFixed(2)),
})

const findSurfaceRoot = (document: PenpotDesignDocument): PenpotShapeNode => {
  const candidates = document.roots
    .map(root => ({ root, parsed: parseLbName(root.name) }))
    .filter(candidate => candidate.parsed?.kind === 'surface')
  if (candidates.length === 0) throw new Error('no LB|surface|... root found')
  if (candidates.length > 1) throw new Error('multiple LB|surface|... roots found; export one surface at a time')
  return candidates[0]!.root
}

export const buildNormalizedSurfaceFromDocument = (config: {
  readonly document: PenpotDesignDocument
  readonly catalog: SurfaceTemplateCatalog
}): BuildNormalizedSurfaceResult => {
  const issues: SurfaceBuildIssue[] = []
  try {
    const root = findSurfaceRoot(config.document)
    const parsedRoot = parseLbName(root.name)
    if (!parsedRoot || parsedRoot.kind !== 'surface') throw new Error(`invalid surface root "${root.name}"`)
    const template = config.catalog.surfaces.find(surface => surface.id === parsedRoot.id)
    if (!template) throw new Error(`surface template not found for "${parsedRoot.id}"`)

    const widgets = root.children
      .map(shape => ({ shape, parsed: parseLbName(shape.name) }))
      .filter(entry => entry.parsed?.kind === 'widget')
      .map(entry => {
        const parsed = entry.parsed
        if (!parsed || parsed.kind !== 'widget') throw new Error(`invalid widget annotation "${entry.shape.name}"`)
        const widgetTemplate = template.widgets.find(widget => widget.id === parsed.id)
        if (!widgetTemplate) throw new Error(`widget template not found for "${parsed.id}"`)
        const bindShapes = childrenNamed(entry.shape, 'bind')
        const bindOverrides = Object.fromEntries(
          bindShapes.map(shape => {
            const key = bindKeyFor(shape)
            if (!key) throw new Error(`invalid bind layer name "${shape.name}"`)
            const variablePath = shape.metadata?.variablePath
            if (!variablePath) throw new Error(`bind "${shape.name}" is missing metadata.variablePath`)
            return [key, variablePath] as const
          }),
        )
        const binds = widgetTemplate.binds.map(binding =>
          bindOverrides[binding.key] === undefined
            ? binding
            : { ...binding, variablePath: bindOverrides[binding.key]! },
        )
        return {
          id: parsed.id,
          type: widgetTypeFor(parsed.type),
          label: widgetTemplate.label,
          region: widgetTemplate.region,
          ...(widgetTemplate.role === undefined ? {} : { role: widgetTemplate.role }),
          componentIds: parsed.componentIds,
          geometry: {
            x: Number(entry.shape.x.toFixed(2)),
            y: Number(entry.shape.y.toFixed(2)),
            width: Number(entry.shape.width.toFixed(2)),
            height: Number(entry.shape.height.toFixed(2)),
          },
          binds,
          ports: stableById(childrenNamed(entry.shape, 'port').map(port => ({
            id: port.id,
            name: portNameFor(port),
            ...asPoint(port, entry.shape),
          }))).map(({ id: _id, ...port }) => port),
        }
      })

    const paths = root.children
      .map(shape => ({ shape, parsed: parseLbName(shape.name) }))
      .filter(entry => entry.parsed?.kind === 'path')
      .map(entry => {
        const parsed = entry.parsed
        if (!parsed || parsed.kind !== 'path') throw new Error(`invalid path annotation "${entry.shape.name}"`)
        const pathTemplate = template.paths.find(path => path.id === parsed.id)
        return {
          id: parsed.id,
          ...(pathTemplate?.label === undefined ? {} : { label: pathTemplate.label }),
          connectionId: parsed.connectionId,
          fromWidgetId: parsed.fromWidgetId,
          fromPortName: parsed.fromPortName,
          toWidgetId: parsed.toWidgetId,
          toPortName: parsed.toPortName,
          waypoints: [],
          binds: pathTemplate?.binds ?? [],
          ...(pathTemplate?.service === undefined ? {} : { service: pathTemplate.service }),
        } as const
      })

    const widgetById = new Map(widgets.map(widget => [widget.id, widget] as const))
    const ensurePort = (widgetId: string, portName: string): void => {
      const widget = widgetById.get(widgetId)
      if (!widget) return
      if (widget.ports.some(port => port.name === portName)) return
      // Fallback for Penpot naming/tree quirks: infer missing port from path endpoints.
      widget.ports = [
        ...widget.ports,
        {
          name: portName,
          x: Number((widget.geometry.width / 2).toFixed(2)),
          y: Number((widget.geometry.height / 2).toFixed(2)),
        },
      ]
      issues.push({
        code: 'inferred-port',
        severity: 'warning',
        message: `inferred missing port "${widgetId}.${portName}" from path endpoints`,
      })
    }
    for (const path of paths) {
      ensurePort(path.fromWidgetId, path.fromPortName)
      ensurePort(path.toWidgetId, path.toPortName)
    }

    return {
      surface: {
        schemaVersion: 1,
        sourceKind: 'penpot',
        designLibraryId: parsedRoot.library,
        designLibraryVersion: parsedRoot.version,
        id: template.id,
        title: template.title,
        ...(template.description === undefined ? {} : { description: template.description }),
        designSize: {
          width: Math.round(root.width),
          height: Math.round(root.height),
        },
        regions: stableById(template.regions.map(region => ({ ...region }))),
        lenses: stableById(template.lenses.map(lens => ({ ...lens }))),
        widgets: stableById(widgets).map(widget => ({
          ...widget,
          ports: [...widget.ports].sort((left, right) => left.name.localeCompare(right.name)),
        })),
        paths: stableById(paths),
      },
      issues,
    }
  } catch (error) {
    issues.push({
      code: 'build-failed',
      severity: 'error',
      message: error instanceof Error ? error.message : String(error),
    })
    return { issues }
  }
}
