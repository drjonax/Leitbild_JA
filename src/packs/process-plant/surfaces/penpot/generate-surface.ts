import type { ProcessSurfaceDefinition } from '../model.ts'
import type { NormalizedDesignSurface } from '../design-sources/model.ts'
import { mapNormalizedDesignToProcessSurface } from './mapper.ts'
import { buildSimulationSemanticCatalog } from './semantic-catalog.ts'
import { validateNormalizedSemanticReferences } from './validation.ts'
import type { CompiledPlantGraph } from '../../graph/index.ts'

export const generateProcessSurfaceFromPenpotSource = (config: {
  readonly source: NormalizedDesignSurface
  readonly graph: CompiledPlantGraph
}): ProcessSurfaceDefinition => {
  const mapped = mapNormalizedDesignToProcessSurface(config.source)
  validateNormalizedSemanticReferences({
    catalog: buildSimulationSemanticCatalog(config.graph),
    surface: mapped,
  })
  return mapped
}
