import { writeFile } from 'node:fs/promises'
import {
  buildProcessSurfaceWidgetCatalog,
  compilePlantGraph,
  processPlantComponentRegistry,
  processPlantPressurizedWaterReactorGraphRef,
  resolveProcessPlantGraphSpec,
} from '../../src/packs/process-plant/index.ts'

type OutputFormat = 'json' | 'text'

const usage = `Usage: bun scripts/process-plant/dump-widget-catalog.ts [options]

Options:
  --graph-ref <id>          Plant graph ref (default: ${processPlantPressurizedWaterReactorGraphRef})
  --surface-id <id>         Limit to one process surface (default: all reference surfaces)
  --design-library-id <id>  Limit to one design library (default: all supported libraries)
  --format <json|text>      Output format (default: json)
  --out <path>              Write output to file instead of stdout

Environment:
  PROCESS_PLANT_GRAPH_REF  Same as --graph-ref when flag is omitted
`

const parseArgs = (argv: ReadonlyArray<string>): {
  readonly graphRef: string
  readonly surfaceId: string | undefined
  readonly designLibraryId: string | undefined
  readonly format: OutputFormat
  readonly outPath: string | undefined
} => {
  let graphRef = process.env.PROCESS_PLANT_GRAPH_REF ?? processPlantPressurizedWaterReactorGraphRef
  let surfaceId: string | undefined
  let designLibraryId: string | undefined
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
    if (arg === '--surface-id') {
      const value = argv[index + 1]
      if (value === undefined) throw new Error('--surface-id requires a value')
      surfaceId = value
      index += 1
      continue
    }
    if (arg === '--design-library-id') {
      const value = argv[index + 1]
      if (value === undefined) throw new Error('--design-library-id requires a value')
      designLibraryId = value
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

  return { graphRef, surfaceId, designLibraryId, format, outPath }
}

const formatText = (payload: ReturnType<typeof buildProcessSurfaceWidgetCatalog>): string => {
  const lines = [
    'Process plant widget catalog',
    `Graph ref: ${payload.graphRef}`,
    `Spec id:   ${payload.specId}`,
    `Title:     ${payload.title}`,
    `Generated: ${payload.generatedAt}`,
    '',
    `Widget types (${payload.widgetTypes.length}):`,
    ...payload.widgetTypes.map(type => `  ${type}`),
    '',
    `Allowed region roles (${payload.allowedRegionRoles.length}):`,
    ...payload.allowedRegionRoles.map(role => `  ${role}`),
    '',
    `Design libraries (${payload.designLibraries.length}):`,
    ...payload.designLibraries.map(libraryId => `  ${libraryId}`),
    '',
    `Suggested widget ids by component id (${payload.counts.componentsWithSuggestedWidgetId}):`,
    ...Object.entries(payload.suggestedWidgetIdsByComponentId).map(([componentId, widgetId]) => `  ${componentId} -> ${widgetId}`),
  ]

  for (const surface of payload.surfaces) {
    lines.push(
      '',
      `Surface: ${surface.surfaceId} (${surface.designLibraryId})`,
      `Title:   ${surface.title}`,
      `Widgets (${surface.widgets.length}):`,
    )
    for (const widget of surface.widgets) {
      lines.push(`  ${widget.id}`)
      lines.push(`    type: ${widget.type}`)
      lines.push(`    label: ${widget.label}`)
      lines.push(`    region: ${widget.region}`)
      if (widget.role !== undefined) lines.push(`    role: ${widget.role}`)
      if (widget.componentIds.length > 0) lines.push(`    componentIds: ${widget.componentIds.join(', ')}`)
      if (widget.deterministicWidgetId !== undefined) lines.push(`    deterministicWidgetId: ${widget.deterministicWidgetId}`)
      if (widget.ports.length > 0) lines.push(`    ports: ${widget.ports.join(', ')}`)
      if (widget.binds.length > 0) {
        lines.push('    binds:')
        for (const binding of widget.binds) {
          lines.push(`      ${binding.key}: ${binding.path}`)
        }
      }
    }
  }

  return `${lines.join('\n')}\n`
}

const main = async (): Promise<void> => {
  const { graphRef, surfaceId, designLibraryId, format, outPath } = parseArgs(process.argv.slice(2))
  const spec = resolveProcessPlantGraphSpec(graphRef)
  const graph = compilePlantGraph(spec, processPlantComponentRegistry)
  const payload = buildProcessSurfaceWidgetCatalog({
    graphRef,
    graph,
    ...(surfaceId === undefined ? {} : { surfaceId }),
    ...(designLibraryId === undefined ? {} : { designLibraryId }),
  })
  const output = format === 'json'
    ? `${JSON.stringify(payload, null, 2)}\n`
    : formatText(payload)

  if (outPath !== undefined) {
    await writeFile(outPath, output, 'utf8')
    console.error(`Wrote widget catalog to ${outPath}`)
    return
  }

  process.stdout.write(output)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
