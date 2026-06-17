export const defaultProcessSurfaceLibraryId = 'reference'

export const selectProcessSurfaceLibraryId = (config: {
  readonly requestedLibraryId?: string
  readonly allowedLibraryIds: ReadonlyArray<string>
}): string => {
  const requested = config.requestedLibraryId ?? defaultProcessSurfaceLibraryId
  if (!config.allowedLibraryIds.includes(requested)) {
    throw new Error(`unsupported process surface design library: ${requested}`)
  }
  return requested
}
