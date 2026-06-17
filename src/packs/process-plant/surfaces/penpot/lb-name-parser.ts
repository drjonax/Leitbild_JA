export interface ParsedLbSurfaceName {
  readonly kind: 'surface'
  readonly id: string
  readonly library: string
  readonly version: string
}

export interface ParsedLbWidgetName {
  readonly kind: 'widget'
  readonly id: string
  readonly type: string
  readonly componentIds: ReadonlyArray<string>
}

export interface ParsedLbPathName {
  readonly kind: 'path'
  readonly id: string
  readonly fromWidgetId: string
  readonly fromPortName: string
  readonly toWidgetId: string
  readonly toPortName: string
  readonly connectionId: string
}

export type ParsedLbName = ParsedLbSurfaceName | ParsedLbWidgetName | ParsedLbPathName

const splitPortRef = (value: string): { readonly widgetId: string; readonly portName: string } => {
  const separator = value.indexOf('.')
  if (separator <= 0 || separator >= value.length - 1) {
    throw new Error(`invalid port reference "${value}", expected <widget>.<port>`)
  }
  return {
    widgetId: value.slice(0, separator).trim(),
    portName: value.slice(separator + 1).trim(),
  }
}

const tokenMapFor = (value: string): ReadonlyMap<string, string> => {
  const parts = value.split('|')
  if (parts.length < 3) throw new Error(`invalid LB annotation "${value}"`)
  if (parts[0] !== 'LB') throw new Error(`invalid LB annotation prefix in "${value}"`)
  const entries = parts.slice(2).map(part => {
    const separator = part.indexOf('=')
    if (separator <= 0 || separator >= part.length - 1) throw new Error(`invalid LB token "${part}" in "${value}"`)
    const key = part.slice(0, separator).trim()
    const tokenValue = part.slice(separator + 1).trim()
    if (key.length === 0 || tokenValue.length === 0) throw new Error(`invalid LB token "${part}" in "${value}"`)
    return [key, tokenValue] as const
  })
  return new Map(entries)
}

const required = (tokens: ReadonlyMap<string, string>, key: string, raw: string): string => {
  const value = tokens.get(key)
  if (!value) throw new Error(`missing "${key}" in "${raw}"`)
  return value
}

const componentIdsFor = (value: string): ReadonlyArray<string> => {
  const ids = value.split(',').map(candidate => candidate.trim()).filter(Boolean)
  if (ids.length === 0) throw new Error('component token must include at least one id')
  return ids
}

export const parseLbName = (value: string): ParsedLbName | null => {
  if (!value.startsWith('LB|')) return null
  const kind = value.split('|')[1]
  if (kind === undefined) throw new Error(`invalid LB annotation "${value}"`)
  const tokens = tokenMapFor(value)
  if (kind === 'surface') {
    return {
      kind,
      id: required(tokens, 'id', value),
      library: required(tokens, 'library', value),
      version: required(tokens, 'version', value),
    }
  }
  if (kind === 'widget') {
    return {
      kind,
      id: required(tokens, 'id', value),
      type: required(tokens, 'type', value),
      componentIds: componentIdsFor(required(tokens, 'component', value)),
    }
  }
  if (kind === 'path') {
    const from = splitPortRef(required(tokens, 'from', value))
    const to = splitPortRef(required(tokens, 'to', value))
    return {
      kind,
      id: required(tokens, 'id', value),
      fromWidgetId: from.widgetId,
      fromPortName: from.portName,
      toWidgetId: to.widgetId,
      toPortName: to.portName,
      connectionId: required(tokens, 'connection', value),
    }
  }
  throw new Error(`unsupported LB annotation kind "${kind}"`)
}
