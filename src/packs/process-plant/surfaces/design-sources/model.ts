import type { ProcessSurfaceWidgetType } from '../model.ts'

export interface NormalizedDesignBinding {
  readonly key: string
  readonly label?: string
  readonly variablePath: string
  readonly digits?: number
  readonly display?: 'number' | 'percent' | 'state'
}

export interface NormalizedDesignPort {
  readonly name: string
  readonly x: number
  readonly y: number
}

export interface NormalizedDesignWidget {
  readonly id: string
  readonly type: ProcessSurfaceWidgetType
  readonly label: string
  readonly region: string
  readonly role?: string
  readonly componentIds: ReadonlyArray<string>
  readonly geometry: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  readonly binds: ReadonlyArray<NormalizedDesignBinding>
  readonly ports: ReadonlyArray<NormalizedDesignPort>
}

export interface NormalizedDesignPath {
  readonly id: string
  readonly label?: string
  readonly connectionId?: string
  readonly fromWidgetId: string
  readonly fromPortName: string
  readonly toWidgetId: string
  readonly toPortName: string
  readonly waypoints: ReadonlyArray<{ readonly x: number; readonly y: number }>
  readonly binds: ReadonlyArray<NormalizedDesignBinding>
  readonly service?: 'primary' | 'steam' | 'feedwater' | 'condensate' | 'electrical' | 'cooling' | 'support'
}

export interface NormalizedDesignSurface {
  readonly schemaVersion: 1
  readonly sourceKind: 'penpot'
  readonly designLibraryId: string
  readonly designLibraryVersion: string
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly designSize: {
    readonly width: number
    readonly height: number
  }
  readonly regions: ReadonlyArray<{
    readonly id: string
    readonly label: string
    readonly role: 'alarms' | 'heat-transfer' | 'primary-system' | 'secondary-system' | 'support-system' | 'unit-status'
    readonly order?: number
  }>
  readonly lenses: ReadonlyArray<{
    readonly id: string
    readonly label: string
    readonly description?: string
    readonly lens?: unknown
  }>
  readonly widgets: ReadonlyArray<NormalizedDesignWidget>
  readonly paths: ReadonlyArray<NormalizedDesignPath>
}
