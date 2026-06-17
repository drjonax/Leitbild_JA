import { writeFile } from 'node:fs/promises'
import {
  buildSimulationSemanticCatalog,
  compilePlantGraph,
  penpotLeitbildMappingContract,
  processPlantComponentRegistry,
  processPlantPressurizedWaterReactorGraphRef,
  resolveProcessPlantGraphSpec,
} from '../../src/packs/process-plant/index.ts'

type OutputFormat = 'json' | 'text'

const usage = `Usage: bun scripts/process-plant/dump-semantic-catalog.ts [options]

Options:
  --graph-ref <id>   Plant graph ref (default: ${processPlantPressurizedWaterReactorGraphRef})
  --format <json|text>  Output format (default: json)
  --out <path>       Write output to file instead of stdout

Environment:
  PROCESS_PLANT_GRAPH_REF  Same as --graph-ref when flag is omitted
`

const parseArgs = (argv: ReadonlyArray<string>): {
  readonly graphRef: string
  readonly format: OutputFormat
  readonly outPath: string | undefined
} => {
  let graphRef = process.env.PROCESS_PLANT_GRAPH_REF ?? processPlantPressurizedWaterReactorGraphRef
  let format: OutputFormat = 'json'
  let outPath: string | undefined

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      console.log(usage.trimEnd())
      process.exit(0)
    }
    if (arg === '--graph-ref') {
      const value = argv[index + 1]
      if (value === undefined) throw new Error('--graph-ref requires a value')
      graphRef = value
      index += 1
      continue
    }
    if (arg === '--format') {
      const value = argv[index + 1]
      if (value !== 'json' && value !== 'text') throw new Error('--format must be json or text')
      format = value
      index += 1
      continue
    }
    if (arg === '--out') {
      const value = argv[index + 1]
      if (value === undefined) throw new Error('--out requires a path')
      outPath = value
      index += 1
      continue
    }
    throw new Error(`unknown argument: ${arg}\n\n${usage.trimEnd()}`)
  }

  return { graphRef, format, outPath }
}

const sorted = (values: ReadonlySet<string>): ReadonlyArray<string> => [...values].sort()

const buildCatalogPayload = (graphRef: string) => {
  const spec = resolveProcessPlantGraphSpec(graphRef)
  const graph = compilePlantGraph(spec, processPlantComponentRegistry)
  const catalog = buildSimulationSemanticCatalog(graph)

  return {
    graphRef,
    specId: graph.specId,
    title: graph.title,
    generatedAt: new Date().toISOString(),
    penpotAnnotationKeys: penpotLeitbildMappingContract.annotationKeys,
    allowedRegions: sorted(catalog.allowedRegions),
    allowedRoles: sorted(catalog.allowedRoles),
    componentIds: sorted(catalog.componentIds),
    connectionIds: sorted(catalog.connectionIds),
    variablePaths: sorted(catalog.variablePaths),
    counts: {
      components: catalog.componentIds.size,
      connections: catalog.connectionIds.size,
      variablePaths: catalog.variablePaths.size,
      allowedRegions: catalog.allowedRegions.size,
      allowedRoles: catalog.allowedRoles.size,
    },
  }
}

const formatText = (payload: ReturnType<typeof buildCatalogPayload>): string => {
  const section = (title: string, items: ReadonlyArray<string>): string => {
    const header = `${title} (${items.length})`
    if (items.length === 0) return `${header}\n  (none)\n`
    return `${header}\n${items.map(item => `  ${item}`).join('\n')}\n`
  }

  return [
    `Process plant semantic catalog`,
    `Graph ref: ${payload.graphRef}`,
    `Spec id:   ${payload.specId}`,
    `Title:     ${payload.title}`,
    `Generated: ${payload.generatedAt}`,
    '',
    'Penpot annotation keys:',
    ...Object.entries(payload.penpotAnnotationKeys).map(([name, key]) => `  ${name}: ${key}`),
    '',
    section('Allowed regions', payload.allowedRegions),
    section('Allowed roles (display profile ids)', payload.allowedRoles),
    section('Component ids', payload.componentIds),
    section('Connection ids', payload.connectionIds),
    section('Variable paths', payload.variablePaths),
  ].join('\n')
}

const main = async (): Promise<void> => {
  const { graphRef, format, outPath } = parseArgs(process.argv.slice(2))
  const payload = buildCatalogPayload(graphRef)
  const output = format === 'json'
    ? `${JSON.stringify(payload, null, 2)}\n`
    : `${formatText(payload)}\n`

  if (outPath !== undefined) {
    await writeFile(outPath, output, 'utf8')
    console.error(`Wrote semantic catalog to ${outPath}`)
    return
  }

  process.stdout.write(output)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
