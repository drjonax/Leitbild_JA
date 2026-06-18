import { createHash } from 'node:crypto'
import type { NormalizedDesignSurface } from './model.ts'

export const defaultProcessSurfacePreviewTtlMs = 30 * 60 * 1_000
export const defaultProcessSurfacePreviewMaxEntries = 200
export const defaultProcessSurfacePreviewMaxEntriesPerControlInstance = 40
export const defaultProcessSurfacePreviewMaxLibrariesPerSurface = 3
export const defaultProcessSurfacePreviewIdempotencyTtlMs = 60 * 60 * 1_000
export const defaultProcessSurfacePreviewIdempotencyMaxEntriesPerControlInstance = 300

export interface ProcessSurfacePreviewOverridesConfig {
  readonly ttlMs: number
  readonly maxEntries: number
  readonly maxEntriesPerControlInstance: number
  readonly maxLibrariesPerSurface: number
  readonly idempotencyTtlMs: number
  readonly idempotencyMaxEntriesPerControlInstance: number
}

export interface ProcessSurfacePreviewOverrideKey {
  readonly controlInstanceId: string
  readonly systemId: string
  readonly surfaceId: string
  readonly designLibraryId: string
}

export interface ProcessSurfacePreviewOverrideEntry {
  readonly key: ProcessSurfacePreviewOverrideKey
  readonly normalizedSurface: NormalizedDesignSurface
  readonly revisionSequence: number
  readonly revisionToken: string
  readonly fingerprint: string
  readonly updatedAt: string
  readonly expiresAtMs: number
}

interface ProcessSurfacePreviewIdempotencyEntry {
  readonly firstSeenMs: number
  readonly fingerprint: string
  readonly overrideKey: string
  readonly revisionToken: string
}

export type SetProcessSurfacePreviewOverrideResult =
  | {
      readonly kind: 'updated'
      readonly entry: ProcessSurfacePreviewOverrideEntry
    }
  | {
      readonly kind: 'replayed'
      readonly entry: ProcessSurfacePreviewOverrideEntry
    }
  | {
      readonly kind: 'conflict'
      readonly message: string
    }
  | {
      readonly kind: 'rejected'
      readonly code: 'preview_capacity_exceeded' | 'preview_library_limit_exceeded'
      readonly message: string
    }

const processSurfacePreviewOverrides = new Map<string, ProcessSurfacePreviewOverrideEntry>()
const processSurfacePreviewKeysByControlInstance = new Map<string, Set<string>>()
const processSurfacePreviewIdempotency = new Map<string, Map<string, ProcessSurfacePreviewIdempotencyEntry>>()

const positiveIntegerFromEnv = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value.trim() === '') return fallback
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

export const processSurfacePreviewOverridesConfigFromEnv = (
  env: Record<string, string | undefined> = process.env,
): ProcessSurfacePreviewOverridesConfig => ({
  ttlMs: positiveIntegerFromEnv(env.LEITBILD_SURFACE_PREVIEW_TTL_MS, defaultProcessSurfacePreviewTtlMs),
  maxEntries: positiveIntegerFromEnv(env.LEITBILD_SURFACE_PREVIEW_MAX_ENTRIES, defaultProcessSurfacePreviewMaxEntries),
  maxEntriesPerControlInstance: positiveIntegerFromEnv(
    env.LEITBILD_SURFACE_PREVIEW_MAX_ENTRIES_PER_CONTROL_INSTANCE,
    defaultProcessSurfacePreviewMaxEntriesPerControlInstance,
  ),
  maxLibrariesPerSurface: positiveIntegerFromEnv(
    env.LEITBILD_SURFACE_PREVIEW_MAX_LIBRARIES_PER_SURFACE,
    defaultProcessSurfacePreviewMaxLibrariesPerSurface,
  ),
  idempotencyTtlMs: positiveIntegerFromEnv(
    env.LEITBILD_SURFACE_PREVIEW_IDEMPOTENCY_TTL_MS,
    defaultProcessSurfacePreviewIdempotencyTtlMs,
  ),
  idempotencyMaxEntriesPerControlInstance: positiveIntegerFromEnv(
    env.LEITBILD_SURFACE_PREVIEW_IDEMPOTENCY_MAX_ENTRIES_PER_CONTROL_INSTANCE,
    defaultProcessSurfacePreviewIdempotencyMaxEntriesPerControlInstance,
  ),
})

const stableJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  const record = value as Readonly<Record<string, unknown>>
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`
}

const fingerprintFor = (value: unknown): string =>
  createHash('sha1').update(stableJson(value)).digest('hex')

const overrideKeyFor = (key: ProcessSurfacePreviewOverrideKey): string =>
  `${key.controlInstanceId}::${key.systemId}::${key.surfaceId}::${key.designLibraryId}`

const registerOverrideForControlInstance = (controlInstanceId: string, key: string): void => {
  const existing = processSurfacePreviewKeysByControlInstance.get(controlInstanceId)
  if (existing) {
    existing.add(key)
    return
  }
  processSurfacePreviewKeysByControlInstance.set(controlInstanceId, new Set([key]))
}

const clearOverrideKey = (key: string): boolean => {
  const existing = processSurfacePreviewOverrides.get(key)
  if (!existing) return false
  processSurfacePreviewOverrides.delete(key)
  const byControlInstance = processSurfacePreviewKeysByControlInstance.get(existing.key.controlInstanceId)
  byControlInstance?.delete(key)
  if (byControlInstance && byControlInstance.size === 0) {
    processSurfacePreviewKeysByControlInstance.delete(existing.key.controlInstanceId)
  }
  return true
}

const pruneToMaxEntries = (config: ProcessSurfacePreviewOverridesConfig): void => {
  if (processSurfacePreviewOverrides.size <= config.maxEntries) return
  const oldest = [...processSurfacePreviewOverrides.entries()]
    .sort((left, right) => left[1].updatedAt.localeCompare(right[1].updatedAt))[0]
  if (!oldest) return
  clearOverrideKey(oldest[0])
}

const prunePerControlInstance = (
  controlInstanceId: string,
  config: ProcessSurfacePreviewOverridesConfig,
): void => {
  const keys = processSurfacePreviewKeysByControlInstance.get(controlInstanceId)
  if (!keys || keys.size <= config.maxEntriesPerControlInstance) return
  const oldest = [...keys]
    .map(key => processSurfacePreviewOverrides.get(key))
    .filter((entry): entry is ProcessSurfacePreviewOverrideEntry => entry !== undefined)
    .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt))[0]
  if (!oldest) return
  clearOverrideKey(overrideKeyFor(oldest.key))
}

const pruneIdempotencyEntries = (
  controlInstanceId: string,
  config: ProcessSurfacePreviewOverridesConfig,
  nowMs: number,
): void => {
  const entries = processSurfacePreviewIdempotency.get(controlInstanceId)
  if (!entries) return
  for (const [key, value] of entries) {
    if (nowMs - value.firstSeenMs >= config.idempotencyTtlMs) entries.delete(key)
  }
  while (entries.size > config.idempotencyMaxEntriesPerControlInstance) {
    const oldest = [...entries.entries()]
      .sort((left, right) => left[1].firstSeenMs - right[1].firstSeenMs)[0]
    if (!oldest) break
    entries.delete(oldest[0])
  }
  if (entries.size === 0) processSurfacePreviewIdempotency.delete(controlInstanceId)
}

export const clearExpiredProcessSurfacePreviewOverrides = (config: {
  readonly nowMs?: number
  readonly limits?: ProcessSurfacePreviewOverridesConfig
} = {}): void => {
  const limits = config.limits ?? processSurfacePreviewOverridesConfigFromEnv()
  const nowMs = config.nowMs ?? Date.now()
  for (const [key, entry] of processSurfacePreviewOverrides) {
    if (entry.expiresAtMs <= nowMs) clearOverrideKey(key)
  }
  for (const controlInstanceId of processSurfacePreviewIdempotency.keys()) {
    pruneIdempotencyEntries(controlInstanceId, limits, nowMs)
  }
}

const libraryCountForSurface = (
  key: ProcessSurfacePreviewOverrideKey,
): number => {
  const keys = processSurfacePreviewKeysByControlInstance.get(key.controlInstanceId)
  if (!keys) return 0
  return [...keys]
    .map(candidate => processSurfacePreviewOverrides.get(candidate))
    .filter((candidate): candidate is ProcessSurfacePreviewOverrideEntry => candidate !== undefined)
    .filter(candidate =>
      candidate.key.systemId === key.systemId
      && candidate.key.surfaceId === key.surfaceId
    )
    .reduce((libraries, candidate) => {
      libraries.add(candidate.key.designLibraryId)
      return libraries
    }, new Set<string>()).size
}

export const setProcessSurfacePreviewOverride = (config: {
  readonly key: ProcessSurfacePreviewOverrideKey
  readonly normalizedSurface: NormalizedDesignSurface
  readonly idempotencyKey?: string
  readonly nowMs?: number
  readonly limits?: ProcessSurfacePreviewOverridesConfig
}): SetProcessSurfacePreviewOverrideResult => {
  const limits = config.limits ?? processSurfacePreviewOverridesConfigFromEnv()
  const nowMs = config.nowMs ?? Date.now()
  clearExpiredProcessSurfacePreviewOverrides({ nowMs, limits })
  const key = overrideKeyFor(config.key)
  const fingerprint = fingerprintFor(config.normalizedSurface)
  const updatedAt = new Date(nowMs).toISOString()
  const existing = processSurfacePreviewOverrides.get(key)

  if (config.idempotencyKey && config.idempotencyKey.length > 0) {
    const entries = processSurfacePreviewIdempotency.get(config.key.controlInstanceId) ?? new Map<string, ProcessSurfacePreviewIdempotencyEntry>()
    if (!processSurfacePreviewIdempotency.has(config.key.controlInstanceId)) {
      processSurfacePreviewIdempotency.set(config.key.controlInstanceId, entries)
    }
    const existingIdempotency = entries.get(config.idempotencyKey)
    if (existingIdempotency) {
      if (existingIdempotency.fingerprint !== fingerprint || existingIdempotency.overrideKey !== key) {
        return {
          kind: 'conflict',
          message: 'idempotency key was reused with a different preview payload',
        }
      }
      const replayEntry = processSurfacePreviewOverrides.get(existingIdempotency.overrideKey)
      if (replayEntry && replayEntry.revisionToken === existingIdempotency.revisionToken) {
        return { kind: 'replayed', entry: replayEntry }
      }
    }
    entries.set(config.idempotencyKey, {
      firstSeenMs: nowMs,
      fingerprint,
      overrideKey: key,
      revisionToken: existing?.revisionToken ?? 'pending',
    })
    pruneIdempotencyEntries(config.key.controlInstanceId, limits, nowMs)
  }

  const isNewKey = existing === undefined
  if (isNewKey) {
    if (processSurfacePreviewOverrides.size + 1 > limits.maxEntries) {
      return {
        kind: 'rejected',
        code: 'preview_capacity_exceeded',
        message: `preview override capacity reached (${limits.maxEntries})`,
      }
    }
    const controlKeyCount = processSurfacePreviewKeysByControlInstance.get(config.key.controlInstanceId)?.size ?? 0
    if (controlKeyCount + 1 > limits.maxEntriesPerControlInstance) {
      return {
        kind: 'rejected',
        code: 'preview_capacity_exceeded',
        message: `preview override capacity reached for control instance ${config.key.controlInstanceId}`,
      }
    }
    const existingLibraries = libraryCountForSurface(config.key)
    if (existingLibraries >= limits.maxLibrariesPerSurface) {
      return {
        kind: 'rejected',
        code: 'preview_library_limit_exceeded',
        message: `preview library limit reached for ${config.key.systemId}:${config.key.surfaceId}`,
      }
    }
  }

  const revisionSequence = (existing?.revisionSequence ?? 0) + 1
  const entry: ProcessSurfacePreviewOverrideEntry = {
    key: config.key,
    normalizedSurface: config.normalizedSurface,
    revisionSequence,
    revisionToken: `preview:${config.key.controlInstanceId}:${config.key.systemId}:${config.key.surfaceId}:${config.key.designLibraryId}:r${revisionSequence}`,
    fingerprint,
    updatedAt,
    expiresAtMs: nowMs + limits.ttlMs,
  }
  processSurfacePreviewOverrides.set(key, entry)
  registerOverrideForControlInstance(config.key.controlInstanceId, key)
  if (config.idempotencyKey && config.idempotencyKey.length > 0) {
    const entries = processSurfacePreviewIdempotency.get(config.key.controlInstanceId)
    const existingIdempotency = entries?.get(config.idempotencyKey)
    if (entries && existingIdempotency) {
      entries.set(config.idempotencyKey, {
        ...existingIdempotency,
        revisionToken: entry.revisionToken,
      })
    }
  }
  pruneToMaxEntries(limits)
  prunePerControlInstance(config.key.controlInstanceId, limits)
  return {
    kind: 'updated',
    entry,
  }
}

export const getProcessSurfacePreviewOverride = (config: {
  readonly key: ProcessSurfacePreviewOverrideKey
  readonly nowMs?: number
  readonly limits?: ProcessSurfacePreviewOverridesConfig
}): ProcessSurfacePreviewOverrideEntry | undefined => {
  const limits = config.limits ?? processSurfacePreviewOverridesConfigFromEnv()
  clearExpiredProcessSurfacePreviewOverrides(
    config.nowMs === undefined
      ? { limits }
      : { nowMs: config.nowMs, limits },
  )
  return processSurfacePreviewOverrides.get(overrideKeyFor(config.key))
}

export const clearProcessSurfacePreviewOverride = (config: {
  readonly key: ProcessSurfacePreviewOverrideKey
}): boolean =>
  clearOverrideKey(overrideKeyFor(config.key))

export const clearControlInstancePreviewOverrides = (controlInstanceId: string): number => {
  const keys = processSurfacePreviewKeysByControlInstance.get(controlInstanceId)
  if (!keys) {
    processSurfacePreviewIdempotency.delete(controlInstanceId)
    return 0
  }
  let cleared = 0
  for (const key of [...keys]) {
    if (clearOverrideKey(key)) cleared += 1
  }
  processSurfacePreviewIdempotency.delete(controlInstanceId)
  return cleared
}

export const processSurfacePreviewOverridesStats = (): {
  readonly overrides: number
  readonly controlInstances: number
  readonly idempotencyEntries: number
} => ({
  overrides: processSurfacePreviewOverrides.size,
  controlInstances: processSurfacePreviewKeysByControlInstance.size,
  idempotencyEntries: [...processSurfacePreviewIdempotency.values()]
    .reduce((sum, entries) => sum + entries.size, 0),
})
