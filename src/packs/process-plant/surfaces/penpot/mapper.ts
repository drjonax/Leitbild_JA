import { processSurfaceDefinitionSchema, type ProcessSurfaceDefinition } from '../model.ts'
import type { NormalizedDesignSurface } from '../design-sources/model.ts'
import { assertDeterministicIdUniqueness } from './deterministic-ids.ts'

export const mapNormalizedDesignToProcessSurface = (
  source: NormalizedDesignSurface,
): ProcessSurfaceDefinition => {
  const widgets = source.widgets.map(widget => {
    return {
      id: widget.id,
      type: widget.type,
      label: widget.label,
      region: widget.region,
      ...(widget.componentIds.length === 0 ? {} : { source: { componentIds: widget.componentIds } }),
      ...(widget.role === undefined ? {} : { role: widget.role }),
      geometry: widget.geometry,
      binds: Object.fromEntries(widget.binds.map(binding => [binding.key, {
        ...(binding.label === undefined ? {} : { label: binding.label }),
        path: binding.variablePath,
        ...(binding.digits === undefined ? {} : { digits: binding.digits }),
        ...(binding.display === undefined ? {} : { display: binding.display }),
      }])),
      ports: Object.fromEntries(widget.ports.map(port => [port.name, { x: port.x, y: port.y }])),
      style: {},
    } as const
  })
  const paths = source.paths.map(path => ({
    id: path.id,
    ...(path.label === undefined ? {} : { label: path.label }),
    ...(path.connectionId === undefined ? {} : { source: { connectionId: path.connectionId } }),
    from: `${path.fromWidgetId}.${path.fromPortName}`,
    to: `${path.toWidgetId}.${path.toPortName}`,
    waypoints: path.waypoints,
    binds: Object.fromEntries(path.binds.map(binding => [binding.key, {
      ...(binding.label === undefined ? {} : { label: binding.label }),
      path: binding.variablePath,
      ...(binding.digits === undefined ? {} : { digits: binding.digits }),
      ...(binding.display === undefined ? {} : { display: binding.display }),
    }])),
    style: path.service === undefined ? {} : { service: path.service },
  }))
  assertDeterministicIdUniqueness(widgets.map(widget => widget.id), 'widget')
  assertDeterministicIdUniqueness(paths.map(path => path.id), 'path')
  return processSurfaceDefinitionSchema.parse({
    schemaVersion: 1,
    id: source.id,
    title: source.title,
    ...(source.description === undefined ? {} : { description: source.description }),
    designSize: source.designSize,
    regions: source.regions.map((region, index) => ({
      id: region.id,
      label: region.label,
      role: region.role,
      order: region.order ?? index,
    })),
    lenses: source.lenses,
    widgets,
    paths,
  })
}
