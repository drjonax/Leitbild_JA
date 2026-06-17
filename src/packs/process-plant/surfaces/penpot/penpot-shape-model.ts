export interface PenpotShapeNode {
  readonly id: string
  readonly name: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly children: ReadonlyArray<PenpotShapeNode>
  readonly metadata?: Readonly<Record<string, string>>
}

export interface PenpotDesignDocument {
  readonly roots: ReadonlyArray<PenpotShapeNode>
}

export interface SurfaceBuildIssue {
  readonly code: string
  readonly message: string
  readonly shapeId?: string
  readonly severity: 'error' | 'warning'
}
