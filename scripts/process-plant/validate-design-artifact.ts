import { readFile } from 'node:fs/promises'
import {
  compilePlantGraph,
  generateProcessSurfaceFromPenpotSource,
  normalizePenpotDesignSource,
  processPlantComponentRegistry,
  processPlantPressurizedWaterReactorGraphRef,
  resolveProcessPlantGraphSpec,
} from '../../src/packs/process-plant/index.ts'

const usage = `Usage: bun scripts/process-plant/validate-design-artifact.ts <artifact-path> [--graph-ref <id>]`

const parseArgs = (argv: ReadonlyArray<string>): { readonly path: string; readonly graphRef: string } => {
  let path: string | undefined
  let graphRef = process.env.PROCESS_PLANT_GRAPH_REF ?? processPlantPressurizedWaterReactorGraphRef
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--graph-ref') {
      const value = argv[index + 1]
      if (!value) throw new Error('--graph-ref requires a value')
      graphRef = value
      index += 1
      continue
    }
    if (!path) {
      path = arg
      continue
    }
    throw new Error(`unexpected argument "${arg}"\n${usage}`)
  }
  if (!path) throw new Error(usage)
  return { path, graphRef }
}

const main = async (): Promise<void> => {
  const args = parseArgs(process.argv.slice(2))
  const raw = await readFile(args.path, 'utf8')
  const payload = JSON.parse(raw) as unknown
  const normalized = normalizePenpotDesignSource(payload)
  const spec = resolveProcessPlantGraphSpec(args.graphRef)
  const graph = compilePlantGraph(spec, processPlantComponentRegistry)
  const surface = generateProcessSurfaceFromPenpotSource({
    source: normalized,
    graph,
  })
  console.log(JSON.stringify({
    ok: true,
    id: surface.id,
    widgets: surface.widgets.length,
    paths: surface.paths.length,
    designLibraryId: normalized.designLibraryId,
    designLibraryVersion: normalized.designLibraryVersion,
  }))
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
