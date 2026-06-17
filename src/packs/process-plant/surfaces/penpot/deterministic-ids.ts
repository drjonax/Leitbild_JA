const slug = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

export const widgetIdForComponent = (componentId: string, role?: string): string =>
  role ? `${slug(componentId)}-${slug(role)}` : slug(componentId)

export const pathIdForConnection = (connectionId: string): string =>
  slug(connectionId)

export const assertDeterministicIdUniqueness = (
  ids: ReadonlyArray<string>,
  kind: 'widget' | 'path',
): void => {
  const seen = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) throw new Error(`duplicate deterministic ${kind} id: ${id}`)
    seen.add(id)
  }
}
