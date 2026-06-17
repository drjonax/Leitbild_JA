import type { CompiledPlantGraph, VariablePath } from '../../graph/index.ts'

export interface SimulationSemanticCatalog {
  readonly componentIds: ReadonlySet<string>
  readonly connectionIds: ReadonlySet<string>
  readonly variablePaths: ReadonlySet<string>
  readonly allowedRegions: ReadonlySet<string>
  readonly allowedRoles: ReadonlySet<string>
}

const allowedRegions = new Set([
  'unit-status',
  'primary',
  'heat-transfer',
  'secondary',
  'support',
  'alarms',
])

export const buildSimulationSemanticCatalog = (
  graph: CompiledPlantGraph,
): SimulationSemanticCatalog => ({
  componentIds: new Set(graph.components.map(component => String(component.id))),
  connectionIds: new Set(graph.links.map(link => String(link.id))),
  variablePaths: new Set(graph.variables.map(variable => String(variable.path as VariablePath))),
  allowedRegions,
  allowedRoles: new Set(graph.displayProfiles.map(profile => String(profile.id))),
})
