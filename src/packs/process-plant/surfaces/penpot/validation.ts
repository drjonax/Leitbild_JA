import type { ProcessSurfaceDefinition } from '../model.ts'
import type { SimulationSemanticCatalog } from './semantic-catalog.ts'

const ensure = (condition: boolean, message: string): void => {
  if (!condition) throw new Error(message)
}

export const validateNormalizedSemanticReferences = (config: {
  readonly catalog: SimulationSemanticCatalog
  readonly surface: ProcessSurfaceDefinition
}): void => {
  for (const widget of config.surface.widgets) {
    if (widget.source !== undefined) {
      for (const componentId of widget.source.componentIds) {
        ensure(config.catalog.componentIds.has(componentId), `unknown simulation component id: ${componentId}`)
      }
    }
    ensure(config.catalog.allowedRegions.has(widget.region), `unknown process surface region: ${widget.region}`)
    for (const binding of Object.values(widget.binds)) {
      ensure(config.catalog.variablePaths.has(binding.path), `unknown simulation variable path: ${binding.path}`)
    }
  }
  for (const path of config.surface.paths) {
    if (path.source !== undefined) {
      ensure(config.catalog.connectionIds.has(path.source.connectionId), `unknown simulation connection id: ${path.source.connectionId}`)
    }
    for (const binding of Object.values(path.binds)) {
      ensure(config.catalog.variablePaths.has(binding.path), `unknown simulation variable path: ${binding.path}`)
    }
  }
}
