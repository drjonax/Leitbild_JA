import { z } from 'zod'
import type { IsoTimestamp } from '../../../core/model/index.ts'
import { idSchema } from '../../../core/model/index.ts'
import type { PackQueryRequest, PackQueryResponse } from '../../../core/packs/protocol.ts'
import {
  projectProcessGraph,
  type VariablePath,
} from '../graph/index.ts'
import type { ProcessPlantSystemRuntime } from '../system-runtime.ts'
import type { ProcessPlantVariableHandle } from '../runtime/variable-table.ts'
import { requireSystem, success } from './common.ts'
import { compileProcessSurface } from '../surfaces/compiler.ts'
import {
  listProcessSurfaceDesignLibraries,
  resolveProcessSurfaceDefinitionForLibrary,
  resolveProcessSurfaceDefinitionForLibraryWithRevision,
} from '../surfaces/design-sources/registry.ts'
import { processPlantReferenceSurfaces } from '../surfaces/reference-unit-overview.ts'
import {
  processSurfaceGraphLensSchema,
  type CompiledProcessSurface,
  type ProcessSurfaceBinding,
  type ProcessSurfaceValue,
} from '../surfaces/model.ts'
import { projectCompiledProcessSurface } from '../surfaces/projection.ts'

const surfaceQuerySchema = z.object({
  systemId: idSchema,
  surfaceId: idSchema,
  designLibraryId: idSchema.optional(),
})

const graphLensQuerySchema = surfaceQuerySchema.extend({
  lens: processSurfaceGraphLensSchema,
})

export const processPlantSurfaceQueryKinds = [
  'process-plant.surfaces.list',
  'process-plant.surface.read',
  'process-plant.surface.snapshot',
  'process-plant.surface.project',
] as const

interface CompiledSurfaceRuntimePlan {
  readonly surface: CompiledProcessSurface
  readonly bindings: ReadonlyMap<VariablePath, ProcessSurfaceBinding>
  readonly bindingHandles: ReadonlyArray<ProcessPlantVariableHandle>
}

const compiledSurfaceCache = new WeakMap<ProcessPlantSystemRuntime, Map<string, CompiledSurfaceRuntimePlan>>()

const compiledSurfaceFor = (
  system: ProcessPlantSystemRuntime,
  surfaceId: string,
  designLibraryId: string,
  preview: { readonly controlInstanceId: string; readonly systemId: string } | undefined,
): CompiledSurfaceRuntimePlan => {
  const graphRevision = `${system.system.graph.specId}:${system.system.graph.components.length}:${system.system.graph.links.length}:${system.system.graph.variables.length}`
  const resolved = resolveProcessSurfaceDefinitionForLibraryWithRevision({
    graph: system.system.graph,
    surfaceId,
    designLibraryId,
    ...(preview === undefined ? {} : { preview }),
  })
  const cacheKey = `${surfaceId}:${designLibraryId}:${resolved.revisionToken}:${graphRevision}:${preview?.controlInstanceId ?? 'no-preview'}`
  const existingCache = compiledSurfaceCache.get(system)
  const existingPlan = existingCache?.get(cacheKey)
  if (existingPlan) return existingPlan
  const definition = resolved.definition
  const surface = compileProcessSurface({ definition, graph: system.system.graph })
  const plan = {
    surface,
    bindings: bindingByPath(surface),
    bindingHandles: surface.bindingPaths.map(path => system.runtime.resolveVariableHandle(path)),
  } satisfies CompiledSurfaceRuntimePlan
  const cache = existingCache ?? new Map<string, CompiledSurfaceRuntimePlan>()
  cache.set(cacheKey, plan)
  if (!existingCache) compiledSurfaceCache.set(system, cache)
  return plan
}

const formatValue = (value: unknown, unit: string, binding: ProcessSurfaceBinding): string => {
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value !== 'number') return String(value)
  const digits = binding.digits ?? 1
  if (binding.display === 'percent') return `${(value * (value <= 1 ? 100 : 1)).toFixed(digits)}%`
  return `${value.toFixed(digits)} ${unit}`.trim()
}

const bindingByPath = (surface: CompiledProcessSurface): ReadonlyMap<VariablePath, ProcessSurfaceBinding> => {
  const bindings = new Map<VariablePath, ProcessSurfaceBinding>()
  for (const widget of surface.widgets) {
    for (const binding of Object.values(widget.binds)) bindings.set(binding.path, binding)
  }
  for (const path of surface.paths) {
    for (const binding of Object.values(path.binds)) bindings.set(binding.path, binding)
  }
  return bindings
}

const snapshotValuesFor = (
  system: ProcessPlantSystemRuntime,
  plan: CompiledSurfaceRuntimePlan,
): ReadonlyArray<ProcessSurfaceValue> => {
  return plan.bindingHandles.map(handle => {
    const variable = system.runtime.readVariableSnapshotHandle(handle)
    const binding = plan.bindings.get(handle.path)
    return {
      path: handle.path,
      label: binding?.label ?? variable.label,
      unit: variable.unit,
      value: variable.value,
      formatted: binding === undefined ? String(variable.value) : formatValue(variable.value, variable.unit, binding),
    }
  })
}

export const answerProcessPlantSurfaceQuery = (config: {
  readonly request: PackQueryRequest
  readonly systems: ReadonlyMap<string, ProcessPlantSystemRuntime>
  readonly at: IsoTimestamp
  readonly controlInstanceId?: string
}): PackQueryResponse | undefined => {
  if (!processPlantSurfaceQueryKinds.some(kind => kind === config.request.kind)) return undefined
  if (config.request.kind === 'process-plant.surfaces.list') {
    const payload = z.object({ systemId: idSchema }).parse(config.request.payload)
    const system = requireSystem(config.systems, payload.systemId)
    const defaultLibraryId = 'reference'
    return success(config.request, {
      systemId: system.system.id,
      designLibraries: listProcessSurfaceDesignLibraries(),
      defaultDesignLibraryId: defaultLibraryId,
      surfaces: processPlantReferenceSurfaces.map(surface => {
        const definition = resolveProcessSurfaceDefinitionForLibrary({
          graph: system.system.graph,
          surfaceId: surface.id,
          designLibraryId: defaultLibraryId,
        })
        return {
          id: definition.id,
          title: definition.title,
          description: definition.description,
          lenses: definition.lenses,
        }
      }),
    }, config.at)
  }
  const payload = surfaceQuerySchema.parse(config.request.payload)
  const system = requireSystem(config.systems, payload.systemId)
  const designLibraryId = payload.designLibraryId ?? 'reference'
  const plan = compiledSurfaceFor(
    system,
    payload.surfaceId,
    designLibraryId,
    config.controlInstanceId
      ? {
          controlInstanceId: config.controlInstanceId,
          systemId: payload.systemId,
        }
      : undefined,
  )
  const surface = plan.surface
  if (config.request.kind === 'process-plant.surface.read') {
    return success(config.request, {
      systemId: system.system.id,
      designLibraryId,
      surface,
    }, config.at)
  }
  if (config.request.kind === 'process-plant.surface.project') {
    const projectPayload = graphLensQuerySchema.parse(config.request.payload)
    const graphProjection = projectProcessGraph({
      graph: system.system.graph,
      ...projectPayload.lens,
    })
    const surfaceProjection = projectCompiledProcessSurface({
      surface,
      graphProjection,
    })
    return success(config.request, {
      systemId: system.system.id,
      designLibraryId,
      surfaceId: surface.id,
      graphProjection: {
        componentIds: graphProjection.componentIds,
        connectionIds: graphProjection.connectionIds,
        diagnostics: graphProjection.diagnostics,
      },
      surfaceProjection: {
        visibleWidgetIds: surfaceProjection.visibleWidgets.map(widget => widget.id),
        visiblePathIds: surfaceProjection.visiblePaths.map(path => path.id),
        hiddenWidgetIds: surfaceProjection.hiddenWidgets.map(widget => widget.id),
        hiddenPathIds: surfaceProjection.hiddenPaths.map(path => path.id),
      },
    }, config.at)
  }
  return success(config.request, {
    systemId: system.system.id,
    designLibraryId,
    surfaceId: surface.id,
    values: snapshotValuesFor(system, plan),
  }, config.at)
}
