import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { processPlantReferenceSurfaces, type ProcessSurfaceDefinition } from '../../src/packs/process-plant/index.ts'

const splitPortRef = (value: string): { readonly widgetId: string; readonly portName: string } => {
  const separator = value.indexOf('.')
  if (separator < 1 || separator >= value.length - 1) throw new Error(`invalid process surface port reference: ${value}`)
  return { widgetId: value.slice(0, separator), portName: value.slice(separator + 1) }
}

const normalizedFromReference = (definition: ProcessSurfaceDefinition, designLibraryId: string, designLibraryVersion: string): unknown => ({
  schemaVersion: 1,
  sourceKind: 'penpot',
  designLibraryId,
  designLibraryVersion,
  id: definition.id,
  title: definition.title,
  description: definition.description,
  designSize: definition.designSize,
  regions: definition.regions,
  lenses: definition.lenses,
  widgets: definition.widgets.map(widget => ({
    id: widget.id,
    type: widget.type,
    label: widget.label,
    region: widget.region,
    role: widget.role,
    componentIds: widget.source?.componentIds ?? [],
    geometry: {
      x: widget.geometry?.x ?? 0,
      y: widget.geometry?.y ?? 0,
      width: widget.geometry?.width ?? 140,
      height: widget.geometry?.height ?? 80,
    },
    binds: Object.entries(widget.binds).map(([key, binding]) => ({
      key,
      label: binding.label,
      variablePath: binding.path,
      digits: binding.digits,
      display: binding.display,
    })),
    ports: Object.entries(widget.ports).map(([name, port]) => ({
      name,
      x: typeof port === 'string' ? 0 : port.x,
      y: typeof port === 'string' ? 0 : port.y,
    })),
  })),
  paths: definition.paths.map(path => {
    const from = splitPortRef(path.from)
    const to = splitPortRef(path.to)
    return {
      id: path.id,
      label: path.label,
      connectionId: path.source?.connectionId,
      fromWidgetId: from.widgetId,
      fromPortName: from.portName,
      toWidgetId: to.widgetId,
      toPortName: to.portName,
      waypoints: path.waypoints,
      binds: Object.entries(path.binds).map(([key, binding]) => ({
        key,
        label: binding.label,
        variablePath: binding.path,
        digits: binding.digits,
        display: binding.display,
      })),
      service: path.style.service,
    }
  }),
})

const main = async (): Promise<void> => {
  const designLibraryId = 'ops-library-a'
  const designLibraryVersion = process.env.DESIGN_LIBRARY_VERSION ?? '1.0.0'
  for (const surface of processPlantReferenceSurfaces) {
    const outPath = `src/packs/process-plant/surfaces/design-sources/artifacts/${designLibraryId}/${surface.id}.${designLibraryVersion}.json`
    await mkdir(dirname(outPath), { recursive: true })
    await writeFile(outPath, `${JSON.stringify(normalizedFromReference(surface, designLibraryId, designLibraryVersion), null, 2)}\n`, 'utf8')
    console.log(`Wrote ${outPath}`)
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
