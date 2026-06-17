import { describe, expect, test } from 'bun:test'
import { parseLbName } from '../src/packs/process-plant/surfaces/penpot/lb-name-parser.ts'

describe('process surface LB annotation parser', () => {
  test('parses surface annotations', () => {
    const parsed = parseLbName('LB|surface|id=unit-overview|library=ops-library-a|version=1.0.0')
    expect(parsed).toEqual({
      kind: 'surface',
      id: 'unit-overview',
      library: 'ops-library-a',
      version: '1.0.0',
    })
  })

  test('parses widget annotations with multiple components', () => {
    const parsed = parseLbName('LB|widget|id=reactor-vessel|type=vessel|component=core,vessel')
    expect(parsed).toEqual({
      kind: 'widget',
      id: 'reactor-vessel',
      type: 'vessel',
      componentIds: ['core', 'vessel'],
    })
  })

  test('parses path annotations', () => {
    const parsed = parseLbName('LB|path|id=primary-hot-leg-a|from=reactor-vessel.hotLegA|to=sg-a.primaryIn|connection=rcs-hot-leg-a')
    expect(parsed).toEqual({
      kind: 'path',
      id: 'primary-hot-leg-a',
      fromWidgetId: 'reactor-vessel',
      fromPortName: 'hotLegA',
      toWidgetId: 'sg-a',
      toPortName: 'primaryIn',
      connectionId: 'rcs-hot-leg-a',
    })
  })

  test('returns null for non-LB names', () => {
    expect(parseLbName('widget/reactor-vessel')).toBeNull()
  })

  test('fails on malformed token payload', () => {
    expect(() => parseLbName('LB|widget|id=reactor-vessel|type=vessel')).toThrow('missing "component"')
  })
})
