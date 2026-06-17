import { writeFile } from 'node:fs/promises'
import {
  buildProcessSurfaceWidgetCatalog,
  buildSimulationSemanticCatalog,
  compilePlantGraph,
  processPlantComponentRegistry,
  processPlantPressurizedWaterReactorGraphRef,
  processPlantReferenceSurfaces,
  resolveProcessPlantGraphSpec,
  type SurfaceTemplateCatalog,
} from '../../src/packs/process-plant/index.ts'

const outPath = 'penpot-plugin/public/catalog.json'

const main = async (): Promise<void> => {
  const graphRef = process.env.PROCESS_PLANT_GRAPH_REF ?? processPlantPressurizedWaterReactorGraphRef
  const spec = resolveProcessPlantGraphSpec(graphRef)
  const graph = compilePlantGraph(spec, processPlantComponentRegistry)
  const semantic = buildSimulationSemanticCatalog(graph)
  const widgetCatalog = buildProcessSurfaceWidgetCatalog({
    graphRef,
    graph,
    designLibraryId: 'reference',
  })

  const catalog: {
    readonly generatedAt: string
    readonly graphRef: string
    readonly specId: string
    readonly semantic: {
      readonly componentIds: ReadonlyArray<string>
      readonly connectionIds: ReadonlyArray<string>
      readonly variablePaths: ReadonlyArray<string>
      readonly allowedRegions: ReadonlyArray<string>
    }
    readonly templates: SurfaceTemplateCatalog
    readonly widgetsBySurface: Readonly<Record<string, ReadonlyArray<{
      readonly id: string
      readonly type: string
      readonly componentIds: ReadonlyArray<string>
      readonly role?: string
      readonly ports: ReadonlyArray<string>
      readonly binds: ReadonlyArray<{ readonly key: string; readonly variablePath: string }>
    }>>>
  } = {
    generatedAt: new Date().toISOString(),
    graphRef,
    specId: graph.specId,
    semantic: {
      componentIds: [...semantic.componentIds].sort(),
      connectionIds: [...semantic.connectionIds].sort(),
      variablePaths: [...semantic.variablePaths].sort(),
      allowedRegions: [...semantic.allowedRegions].sort(),
    },
    templates: {
      surfaces: processPlantReferenceSurfaces.map(surface => ({
        id: surface.id,
        title: surface.title,
        ...(surface.description === undefined ? {} : { description: surface.description }),
        regions: surface.regions.map(region => ({
          id: region.id,
          label: region.label,
          role: region.role,
          ...(region.order === undefined ? {} : { order: region.order }),
        })),
        lenses: surface.lenses.map(lens => ({
          id: lens.id,
          label: lens.label,
          ...(lens.description === undefined ? {} : { description: lens.description }),
          ...(lens.lens === undefined ? {} : { lens: lens.lens }),
        })),
        widgets: surface.widgets.map(widget => ({
          id: widget.id,
          label: widget.label,
          region: widget.region,
          ...(widget.role === undefined ? {} : { role: widget.role }),
          binds: Object.entries(widget.binds).map(([key, binding]) => ({
            key,
            ...(binding.label === undefined ? {} : { label: binding.label }),
            variablePath: String(binding.path),
            ...(binding.digits === undefined ? {} : { digits: binding.digits }),
            ...(binding.display === undefined ? {} : { display: binding.display }),
          })),
        })),
        paths: surface.paths.map(path => ({
          id: path.id,
          ...(path.label === undefined ? {} : { label: path.label }),
          ...(path.style.service === undefined ? {} : { service: path.style.service }),
          binds: Object.entries(path.binds).map(([key, binding]) => ({
            key,
            ...(binding.label === undefined ? {} : { label: binding.label }),
            variablePath: String(binding.path),
            ...(binding.digits === undefined ? {} : { digits: binding.digits }),
            ...(binding.display === undefined ? {} : { display: binding.display }),
          })),
        })),
      })),
    },
    widgetsBySurface: Object.fromEntries(widgetCatalog.surfaces.map(surface => [
      surface.surfaceId,
      surface.widgets.map(widget => ({
        id: widget.id,
        type: widget.type,
        componentIds: widget.componentIds,
        ...(widget.role === undefined ? {} : { role: widget.role }),
        ports: widget.ports,
        binds: widget.binds.map(binding => ({
          key: binding.key,
          variablePath: binding.path,
        })),
      })),
    ])),
  }

  await writeFile(outPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')
  console.log(`Wrote plugin catalog to ${outPath}`)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
