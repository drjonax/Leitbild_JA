import { z } from 'zod'

export const penpotLeitbildAnnotationSchema = z.object({
  componentId: z.string().min(1).optional(),
  connectionId: z.string().min(1).optional(),
  variablePath: z.string().min(1).optional(),
  region: z.string().min(1).optional(),
  role: z.string().min(1).optional(),
}).strict()

export type PenpotLeitbildAnnotation = z.infer<typeof penpotLeitbildAnnotationSchema>

export const parsePenpotLeitbildAnnotation = (value: unknown): PenpotLeitbildAnnotation =>
  penpotLeitbildAnnotationSchema.parse(value)
