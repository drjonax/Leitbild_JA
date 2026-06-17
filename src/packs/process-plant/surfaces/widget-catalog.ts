import type { CompiledPlantGraph } from '../graph/index.ts'
import {
  processSurfaceRegionRoleSchema,
  processSurfaceWidgetTypeSchema,
  type ProcessSurfaceDefinition,
  type ProcessSurfaceWidgetType,
} from './model.ts'
import { listProcessSurfaceDesignLibraries, resolveProcessSurfaceDefinitionForLibrary } from './design-sources/registry.ts'
import { widgetIdForComponent } from './penpot/deterministic-ids.ts'
import { processPlantReferenceSurfaces } from './reference-unit-overview.ts'

export interface ProcessSurfaceWidgetCatalogBinding {
  readonly key: string
  readonly path: string
  readonly label?: string
}

export interface ProcessSurfaceWidgetCatalogWidget {
  readonly id: string
  readonly type: ProcessSurfaceWidgetType
  readonly label: string
  readonly region: string
  readonly role?: string
  readonly componentIds: ReadonlyArray<string>
  readonly deterministicWidgetId?: string
  readonly ports: ReadonlyArray<string>
  readonly binds: ReadonlyArray<ProcessSurfaceWidgetCatalogBinding>
}

export interface ProcessSurfaceWidgetCatalogSurface {
  readonly surfaceId: string
  readonly title: string
  readonly designLibraryId: string
  readonly widgets: ReadonlyArray<ProcessSurfaceWidgetCatalogWidget>
}

export interface ProcessSurfaceWidgetCatalog {
  readonly graphRef: string
  readonly specId: string
  readonly title: string
  readonly generatedAt: string
  readonly widgetTypes: ReadonlyArray<ProcessSurfaceWidgetType>
  readonly allowedRegionRoles: ReadonlyArray<string>
  readonly designLibraries: ReadonlyArray<string>
  readonly suggestedWidgetIdsByComponentId: Readonly<Record<string, string>>
  readonly surfaces: ReadonlyArray<ProcessSurfaceWidgetCatalogSurface>
  readonly counts: {
    readonly widgetTypes: number
    readonly designLibraries: number
    readonly surfaces: number
    readonly widgets: number
    readonly componentsWithSuggestedWidgetId: number
  }
}

const widgetEntryFor = (
  widget: ProcessSurfaceDefinition['widgets'][number],
): ProcessSurfaceWidgetCatalogWidget => {
  const componentIds = widget.source?.componentIds.map(String) ?? []
  const deterministicWidgetId = componentIds.length === 1
    ? widgetIdForComponent(componentIds[0]!, widget.role)
    : componentIds.length > 1
      ? widgetIdForComponent(componentIds.join('-'), widget.role)
      : undefined

  return {
    id: widget.id,
    type: widget.type,
    label: widget.label,
    region: widget.region,
    ...(widget.role === undefined ? {} : { role: widget.role }),
    componentIds,
    ...(deterministicWidgetId === undefined ? {} : { deterministicWidgetId }),
    ports: Object.keys(widget.ports).sort(),
    binds: Object.entries(widget.binds)
      .map(([key, binding]) => ({
        key,
        path: String(binding.path),
        ...(binding.label === undefined ? {} : { label: binding.label }),
      }))
      .sort((left, right) => left.key.localeCompare(right.key)),
  }
}

const surfaceEntryFor = (config: {
  readonly graph: CompiledPlantGraph
  readonly surfaceId: string
  readonly designLibraryId: string
}): ProcessSurfaceWidgetCatalogSurface => {
  const definition = resolveProcessSurfaceDefinitionForLibrary({
    graph: config.graph,
    surfaceId: config.surfaceId,
    designLibraryId: config.designLibraryId,
  })
  return {
    surfaceId: definition.id,
    title: definition.title,
    designLibraryId: config.designLibraryId,
    widgets: definition.widgets
      .map(widgetEntryFor)
      .sort((left, right) => left.id.localeCompare(right.id)),
  }
}

export const buildProcessSurfaceWidgetCatalog = (config: {
  readonly graphRef: string
  readonly graph: CompiledPlantGraph
  readonly surfaceId?: string
  readonly designLibraryId?: string
}): ProcessSurfaceWidgetCatalog => {
  const designLibraries = listProcessSurfaceDesignLibraries()
  const selectedLibraries = config.designLibraryId === undefined
    ? designLibraries
    : designLibraries.filter(libraryId => libraryId === config.designLibraryId)
  if (selectedLibraries.length === 0) {
    throw new Error(`unsupported process surface design library: ${config.designLibraryId}`)
  }

  const surfaceIds = config.surfaceId === undefined
    ? processPlantReferenceSurfaces.map(surface => surface.id)
    : [config.surfaceId]
  if (surfaceIds.length === 0 || processPlantReferenceSurfaces.every(surface => !surfaceIds.includes(surface.id))) {
    throw new Error(`process plant surface not found: ${config.surfaceId}`)
  }

  const surfaces = surfaceIds.flatMap(surfaceId =>
    selectedLibraries.map(designLibraryId => surfaceEntryFor({
      graph: config.graph,
      surfaceId,
      designLibraryId,
    })),
  )

  const suggestedWidgetIdsByComponentId = Object.fromEntries(
    config.graph.components
      .map(component => [String(component.id), widgetIdForComponent(String(component.id))] as const)
      .sort(([left], [right]) => left.localeCompare(right)),
  )

  const widgets = surfaces.flatMap(surface => surface.widgets)

  return {
    graphRef: config.graphRef,
    specId: config.graph.specId,
    title: config.graph.title,
    generatedAt: new Date().toISOString(),
    widgetTypes: [...processSurfaceWidgetTypeSchema.options],
    allowedRegionRoles: [...processSurfaceRegionRoleSchema.options],
    designLibraries: [...selectedLibraries],
    suggestedWidgetIdsByComponentId,
    surfaces,
    counts: {
      widgetTypes: processSurfaceWidgetTypeSchema.options.length,
      designLibraries: selectedLibraries.length,
      surfaces: surfaces.length,
      widgets: widgets.length,
      componentsWithSuggestedWidgetId: Object.keys(suggestedWidgetIdsByComponentId).length,
    },
  }
}
