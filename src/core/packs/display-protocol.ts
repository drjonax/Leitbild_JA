import type { OperationalObject } from '../model/index.ts'

export interface PackDisplayCapability {
  readonly id: string
  readonly label: string
  readonly packId: string
  readonly displayKind: string
  readonly defaultLibraryId: string
  readonly supportedLibraryIds: ReadonlyArray<string>
  readonly preloadPriority?: 'idle' | 'after-ready'
}

export interface PackDisplayContext {
  readonly objects: ReadonlyArray<OperationalObject>
}

export interface PackObjectDisplay {
  readonly capabilityId: string
  readonly objectId: string
  readonly systemId: string
  readonly label: string
}
