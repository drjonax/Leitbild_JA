import type { ControlInstanceId } from '../../core/model/index.ts'
import type {
  CompiledProcessSurface,
  ProcessSurfaceGraphLens,
  ProcessSurfaceValue,
} from '../../packs/process-plant/surfaces/index.ts'
import { queryControlInstancePack } from '../control-instance-client.ts'

export interface ProcessSurfaceLensOption {
  readonly id: string
  readonly label: string
  readonly description?: string
  readonly lens?: ProcessSurfaceGraphLens
}

export interface ProcessSurfaceListItem {
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly lenses: ReadonlyArray<ProcessSurfaceLensOption>
}

export interface ProcessSurfaceListResult {
  readonly surfaces: ReadonlyArray<ProcessSurfaceListItem>
  readonly designLibraries: ReadonlyArray<string>
  readonly defaultDesignLibraryId: string
}

export interface ProcessSurfaceSnapshot {
  readonly systemId: string
  readonly surfaceId: string
  readonly designLibraryId: string
  readonly values: ReadonlyArray<ProcessSurfaceValue>
}

export interface ProcessSurfaceProjection {
  readonly systemId: string
  readonly surfaceId: string
  readonly designLibraryId: string
  readonly graphProjection: {
    readonly componentIds: ReadonlyArray<string>
    readonly connectionIds: ReadonlyArray<string>
    readonly diagnostics: ReadonlyArray<Record<string, unknown>>
  }
  readonly surfaceProjection: {
    readonly visibleWidgetIds: ReadonlyArray<string>
    readonly visiblePathIds: ReadonlyArray<string>
    readonly hiddenWidgetIds: ReadonlyArray<string>
    readonly hiddenPathIds: ReadonlyArray<string>
  }
}

export type ProcessPlantArtifactKind = 'authored-spec' | 'compiled-graph-mermaid'

export interface ProcessPlantArtifact {
  readonly systemId: string
  readonly artifact: ProcessPlantArtifactKind
  readonly title: string
  readonly language: 'json' | 'mermaid'
  readonly content: string
  readonly metadata: {
    readonly specId: string
    readonly componentCount: number
    readonly linkCount: number
    readonly variableCount: number
  }
}

const assertObject = (value: unknown, message: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(message)
  return value as Record<string, unknown>
}

const assertArray = (value: unknown, message: string): ReadonlyArray<unknown> => {
  if (!Array.isArray(value)) throw new Error(message)
  return value
}

const assertString = (value: unknown, message: string): string => {
  if (typeof value !== 'string') throw new Error(message)
  return value
}

const assertNumber = (value: unknown, message: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(message)
  return value
}

const requireOkResult = (value: unknown): Record<string, unknown> => {
  const envelope = assertObject(value, 'process surface query returned a malformed response')
  if (envelope.ok !== true) throw new Error(typeof envelope.reason === 'string' ? envelope.reason : 'process surface query failed')
  return assertObject(envelope.result, 'process surface query returned a malformed result')
}

const parseLensOption = (value: unknown): ProcessSurfaceLensOption => {
  const lens = assertObject(value, 'process surface lens option is malformed')
  return {
    id: assertString(lens.id, 'process surface lens option requires id'),
    label: assertString(lens.label, 'process surface lens option requires label'),
    ...(typeof lens.description === 'string' ? { description: lens.description } : {}),
    ...(lens.lens === undefined ? {} : { lens: assertObject(lens.lens, 'process surface lens option has malformed lens') as unknown as ProcessSurfaceGraphLens }),
  }
}

const parseSurfaceValues = (value: unknown): ReadonlyArray<ProcessSurfaceValue> =>
  assertArray(value, 'process surface snapshot result has no values array').map(item => {
    const record = assertObject(item, 'process surface value is malformed')
    return {
      path: assertString(record.path, 'process surface value requires path') as ProcessSurfaceValue['path'],
      label: assertString(record.label, 'process surface value requires label'),
      unit: assertString(record.unit, 'process surface value requires unit'),
      value: record.value,
      formatted: assertString(record.formatted, 'process surface value requires formatted'),
    }
  })

const parseCompiledProcessSurface = (value: unknown): CompiledProcessSurface => {
  const surface = assertObject(value, 'process surface read result has no surface')
  const designSize = assertObject(surface.designSize, 'process surface requires designSize')
  if (typeof designSize.width !== 'number' || typeof designSize.height !== 'number') {
    throw new Error('process surface designSize requires numeric width and height')
  }
  return {
    id: assertString(surface.id, 'process surface requires id'),
    title: assertString(surface.title, 'process surface requires title'),
    ...(typeof surface.description === 'string' ? { description: surface.description } : {}),
    designSize: { width: designSize.width, height: designSize.height },
    lenses: assertArray(surface.lenses, 'process surface requires lenses').map(parseLensOption),
    widgets: assertArray(surface.widgets, 'process surface requires widgets') as CompiledProcessSurface['widgets'],
    paths: assertArray(surface.paths, 'process surface requires paths') as CompiledProcessSurface['paths'],
    bindingPaths: assertArray(surface.bindingPaths, 'process surface requires bindingPaths') as CompiledProcessSurface['bindingPaths'],
  }
}

export const listProcessSurfaces = async (
  controlInstanceId: ControlInstanceId,
  systemId: string,
): Promise<ProcessSurfaceListResult> => {
  const body = await queryControlInstancePack(controlInstanceId, {
    packId: 'process-plant',
    kind: 'process-plant.surfaces.list',
    payload: { systemId },
  })
  const result = requireOkResult(body.response)
  const surfaces = assertArray(result.surfaces, 'process surface list result has no surfaces array').map(item => {
    const surface = assertObject(item, 'process surface list item is malformed')
    if (typeof surface.id !== 'string' || typeof surface.title !== 'string') throw new Error('process surface list item requires id and title')
    return {
      id: surface.id,
      title: surface.title,
      ...(typeof surface.description === 'string' ? { description: surface.description } : {}),
      lenses: assertArray(surface.lenses, 'process surface list item requires lenses').map(parseLensOption),
    }
  })
  return {
    surfaces,
    designLibraries: assertArray(result.designLibraries, 'process surface list result has no designLibraries').map(item =>
      assertString(item, 'process surface design library id must be a string')),
    defaultDesignLibraryId: assertString(result.defaultDesignLibraryId, 'process surface list result has no defaultDesignLibraryId'),
  }
}

export const readProcessSurface = async (
  controlInstanceId: ControlInstanceId,
  systemId: string,
  surfaceId: string,
  designLibraryId?: string,
): Promise<CompiledProcessSurface> => {
  const body = await queryControlInstancePack(controlInstanceId, {
    packId: 'process-plant',
    kind: 'process-plant.surface.read',
    payload: { systemId, surfaceId, ...(designLibraryId === undefined ? {} : { designLibraryId }) },
  })
  const result = requireOkResult(body.response)
  return parseCompiledProcessSurface(result.surface)
}

export const readProcessSurfaceSnapshot = async (
  controlInstanceId: ControlInstanceId,
  systemId: string,
  surfaceId: string,
  designLibraryId?: string,
): Promise<ProcessSurfaceSnapshot> => {
  const body = await queryControlInstancePack(controlInstanceId, {
    packId: 'process-plant',
    kind: 'process-plant.surface.snapshot',
    payload: { systemId, surfaceId, ...(designLibraryId === undefined ? {} : { designLibraryId }) },
  })
  const result = requireOkResult(body.response)
  if (typeof result.systemId !== 'string' || typeof result.surfaceId !== 'string' || typeof result.designLibraryId !== 'string') {
    throw new Error('process surface snapshot result requires systemId, surfaceId, and designLibraryId')
  }
  return {
    systemId: result.systemId,
    surfaceId: result.surfaceId,
    designLibraryId: result.designLibraryId,
    values: parseSurfaceValues(result.values),
  }
}

export const readProcessSurfaceProjection = async (
  controlInstanceId: ControlInstanceId,
  systemId: string,
  surfaceId: string,
  lens: ProcessSurfaceGraphLens,
  designLibraryId?: string,
): Promise<ProcessSurfaceProjection> => {
  const body = await queryControlInstancePack(controlInstanceId, {
    packId: 'process-plant',
    kind: 'process-plant.surface.project',
    payload: { systemId, surfaceId, lens, ...(designLibraryId === undefined ? {} : { designLibraryId }) },
  })
  const result = requireOkResult(body.response)
  if (typeof result.systemId !== 'string' || typeof result.surfaceId !== 'string' || typeof result.designLibraryId !== 'string') {
    throw new Error('process surface projection result requires systemId, surfaceId, and designLibraryId')
  }
  const graphProjection = assertObject(result.graphProjection, 'process surface projection result has no graphProjection')
  const surfaceProjection = assertObject(result.surfaceProjection, 'process surface projection result has no surfaceProjection')
  return {
    systemId: result.systemId,
    surfaceId: result.surfaceId,
    designLibraryId: result.designLibraryId,
    graphProjection: {
      componentIds: assertArray(graphProjection.componentIds, 'process surface graph projection has no componentIds') as ReadonlyArray<string>,
      connectionIds: assertArray(graphProjection.connectionIds, 'process surface graph projection has no connectionIds') as ReadonlyArray<string>,
      diagnostics: assertArray(graphProjection.diagnostics, 'process surface graph projection has no diagnostics') as ReadonlyArray<Record<string, unknown>>,
    },
    surfaceProjection: {
      visibleWidgetIds: assertArray(surfaceProjection.visibleWidgetIds, 'process surface projection has no visibleWidgetIds') as ReadonlyArray<string>,
      visiblePathIds: assertArray(surfaceProjection.visiblePathIds, 'process surface projection has no visiblePathIds') as ReadonlyArray<string>,
      hiddenWidgetIds: assertArray(surfaceProjection.hiddenWidgetIds, 'process surface projection has no hiddenWidgetIds') as ReadonlyArray<string>,
      hiddenPathIds: assertArray(surfaceProjection.hiddenPathIds, 'process surface projection has no hiddenPathIds') as ReadonlyArray<string>,
    },
  }
}

export const readProcessPlantArtifact = async (
  controlInstanceId: ControlInstanceId,
  systemId: string,
  artifact: ProcessPlantArtifactKind,
): Promise<ProcessPlantArtifact> => {
  const body = await queryControlInstancePack(controlInstanceId, {
    packId: 'process-plant',
    kind: 'process-plant.artifact.read',
    payload: { systemId, artifact },
  })
  const result = requireOkResult(body.response)
  const metadata = assertObject(result.metadata, 'process plant artifact result requires metadata')
  const language = assertString(result.language, 'process plant artifact result requires language')
  if (language !== 'json' && language !== 'mermaid') throw new Error(`unsupported process plant artifact language: ${language}`)
  const returnedArtifact = assertString(result.artifact, 'process plant artifact result requires artifact')
  if (returnedArtifact !== 'authored-spec' && returnedArtifact !== 'compiled-graph-mermaid') {
    throw new Error(`unsupported process plant artifact kind: ${returnedArtifact}`)
  }
  return {
    systemId: assertString(result.systemId, 'process plant artifact result requires systemId'),
    artifact: returnedArtifact,
    title: assertString(result.title, 'process plant artifact result requires title'),
    language,
    content: assertString(result.content, 'process plant artifact result requires content'),
    metadata: {
      specId: assertString(metadata.specId, 'process plant artifact metadata requires specId'),
      componentCount: assertNumber(metadata.componentCount, 'process plant artifact metadata requires componentCount'),
      linkCount: assertNumber(metadata.linkCount, 'process plant artifact metadata requires linkCount'),
      variableCount: assertNumber(metadata.variableCount, 'process plant artifact metadata requires variableCount'),
    },
  }
}
