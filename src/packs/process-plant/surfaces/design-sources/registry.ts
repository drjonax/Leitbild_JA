import type { CompiledPlantGraph } from '../../graph/index.ts'
import { processPlantReferenceSurfaces } from '../reference-unit-overview.ts'
import type { ProcessSurfaceDefinition } from '../model.ts'
import { normalizePenpotDesignSource } from './penpot-adapter.ts'
import { generateProcessSurfaceFromPenpotSource } from '../penpot/generate-surface.ts'
import { defaultProcessSurfaceLibraryId } from './library-selection.ts'
import { processSurfaceDesignLibraryIds, type ProcessSurfaceDesignLibraryId } from './design-libraries.ts'
import { getProcessSurfacePreviewOverride } from './preview-overrides.ts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export interface ResolvedProcessSurfaceDefinition {
  readonly definition: ProcessSurfaceDefinition
  readonly revisionToken: string
}

export interface ProcessSurfacePreviewContext {
  readonly controlInstanceId: string
  readonly systemId: string
}

const authoredSurfaceFor = (surfaceId: string): ProcessSurfaceDefinition => {
  const surface = processPlantReferenceSurfaces.find(candidate => candidate.id === surfaceId)
  if (!surface) throw new Error(`process plant surface not found: ${surfaceId}`)
  return surface
}

interface DesignLibraryArtifactManifest {
  readonly version: string
  readonly surfaces: ReadonlyArray<{
    readonly id: string
    readonly file: string
    readonly checksum?: string
  }>
}

const parsedManifestCache = new Map<string, DesignLibraryArtifactManifest>()
const parsedSurfacePayloadCache = new Map<string, unknown>()

const artifactsRootFor = (libraryId: ProcessSurfaceDesignLibraryId): string =>
  resolve(import.meta.dir, 'artifacts', libraryId)

const manifestFor = (libraryId: ProcessSurfaceDesignLibraryId): DesignLibraryArtifactManifest => {
  const cached = parsedManifestCache.get(libraryId)
  if (cached) return cached
  const path = resolve(artifactsRootFor(libraryId), 'manifest.json')
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`process surface design library manifest read failed for ${libraryId}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`process surface design library manifest is invalid for ${libraryId}`)
  }
  const manifest = parsed as Record<string, unknown>
  if (typeof manifest.version !== 'string' || manifest.version.length === 0) {
    throw new Error(`process surface design library manifest version missing for ${libraryId}`)
  }
  if (!Array.isArray(manifest.surfaces)) {
    throw new Error(`process surface design library manifest surfaces missing for ${libraryId}`)
  }
  const surfaces = manifest.surfaces.map(entry => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`process surface design library manifest has invalid surface entry for ${libraryId}`)
    }
    const surface = entry as Record<string, unknown>
    if (typeof surface.id !== 'string' || surface.id.length === 0) {
      throw new Error(`process surface design library manifest surface id missing for ${libraryId}`)
    }
    if (typeof surface.file !== 'string' || surface.file.length === 0) {
      throw new Error(`process surface design library manifest surface file missing for ${libraryId}`)
    }
    if (surface.checksum !== undefined && typeof surface.checksum !== 'string') {
      throw new Error(`process surface design library manifest surface checksum invalid for ${libraryId}:${surface.id}`)
    }
    return {
      id: surface.id,
      file: surface.file,
      ...(surface.checksum === undefined ? {} : { checksum: surface.checksum }),
    }
  })
  const normalized: DesignLibraryArtifactManifest = {
    version: manifest.version,
    surfaces,
  }
  parsedManifestCache.set(libraryId, normalized)
  return normalized
}

const normalizedPayloadFor = (config: {
  readonly libraryId: ProcessSurfaceDesignLibraryId
  readonly surfaceId: string
}): { readonly payload: unknown; readonly manifestVersion: string } => {
  const manifest = manifestFor(config.libraryId)
  const surface = manifest.surfaces.find(candidate => candidate.id === config.surfaceId)
  if (!surface) {
    throw new Error(`process surface artifact not found for library ${config.libraryId}: ${config.surfaceId}`)
  }
  const key = `${config.libraryId}:${surface.file}`
  const cached = parsedSurfacePayloadCache.get(key)
  if (cached) return { payload: cached, manifestVersion: manifest.version }
  const path = resolve(artifactsRootFor(config.libraryId), surface.file)
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`process surface artifact read failed for ${config.libraryId}:${config.surfaceId}: ${error instanceof Error ? error.message : String(error)}`)
  }
  parsedSurfacePayloadCache.set(key, parsed)
  return { payload: parsed, manifestVersion: manifest.version }
}

export const listProcessSurfaceDesignLibraries = (): ReadonlyArray<string> =>
  [...processSurfaceDesignLibraryIds]

export const resolveProcessSurfaceDefinitionForLibraryWithRevision = (config: {
  readonly graph: CompiledPlantGraph
  readonly surfaceId: string
  readonly designLibraryId: string
  readonly preview?: ProcessSurfacePreviewContext
}): ResolvedProcessSurfaceDefinition => {
  if (config.preview) {
    const preview = getProcessSurfacePreviewOverride({
      key: {
        controlInstanceId: config.preview.controlInstanceId,
        systemId: config.preview.systemId,
        surfaceId: config.surfaceId,
        designLibraryId: config.designLibraryId,
      },
    })
    if (preview) {
      return {
        definition: generateProcessSurfaceFromPenpotSource({
          source: preview.normalizedSurface,
          graph: config.graph,
        }),
        revisionToken: preview.revisionToken,
      }
    }
  }
  if (config.designLibraryId === defaultProcessSurfaceLibraryId) {
    return {
      definition: authoredSurfaceFor(config.surfaceId),
      revisionToken: 'reference:0.0.0-authored',
    }
  }
  if (config.designLibraryId === 'ops-library-a') {
    const artifact = normalizedPayloadFor({
      libraryId: 'ops-library-a',
      surfaceId: config.surfaceId,
    })
    const normalized = normalizePenpotDesignSource(artifact.payload)
    return {
      definition: generateProcessSurfaceFromPenpotSource({
        source: normalized,
        graph: config.graph,
      }),
      revisionToken: `${normalized.designLibraryId}:${normalized.designLibraryVersion}:${artifact.manifestVersion}`,
    }
  }
  throw new Error(`unsupported process surface design library: ${config.designLibraryId}`)
}

export const resolveProcessSurfaceDefinitionForLibrary = (config: {
  readonly graph: CompiledPlantGraph
  readonly surfaceId: string
  readonly designLibraryId: string
  readonly preview?: ProcessSurfacePreviewContext
}): ProcessSurfaceDefinition =>
  resolveProcessSurfaceDefinitionForLibraryWithRevision(config).definition
