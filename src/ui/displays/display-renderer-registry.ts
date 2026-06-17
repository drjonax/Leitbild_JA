import type { Component } from 'svelte'

export interface DisplayRendererRegistration {
  readonly packId: string
  readonly displayKind: string
  readonly designLibraryId: string
  readonly load: () => Promise<Component>
}

const registry = new Map<string, DisplayRendererRegistration>()

const keyFor = (registration: {
  readonly packId: string
  readonly displayKind: string
  readonly designLibraryId: string
}): string =>
  `${registration.packId}:${registration.displayKind}:${registration.designLibraryId}`

export const registerDisplayRenderer = (registration: DisplayRendererRegistration): void => {
  registry.set(keyFor(registration), registration)
}

export const resolveDisplayRenderer = (config: {
  readonly packId: string
  readonly displayKind: string
  readonly designLibraryId: string
}): DisplayRendererRegistration | null =>
  registry.get(keyFor(config)) ?? null
