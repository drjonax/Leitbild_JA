import { z } from 'zod'
import type { NormalizedDesignSurface } from './model.ts'

const bindingSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1).optional(),
  variablePath: z.string().min(1),
  digits: z.number().int().nonnegative().optional(),
  display: z.enum(['number', 'percent', 'state']).optional(),
}).strict()

const portSchema = z.object({
  name: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
}).strict()

const widgetSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['alarmStrip', 'heatExchanger', 'label', 'numericReadout', 'pump', 'statusBanner', 'trendMini', 'valve', 'vessel']),
  label: z.string().min(1),
  region: z.string().min(1),
  role: z.string().min(1).optional(),
  componentIds: z.array(z.string().min(1)).default([]),
  geometry: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().positive(),
    height: z.number().positive(),
  }).strict(),
  binds: z.array(bindingSchema).default([]),
  ports: z.array(portSchema).default([]),
}).strict()

const pathSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).optional(),
  connectionId: z.string().min(1).optional(),
  fromWidgetId: z.string().min(1),
  fromPortName: z.string().min(1),
  toWidgetId: z.string().min(1),
  toPortName: z.string().min(1),
  waypoints: z.array(z.object({ x: z.number().finite(), y: z.number().finite() }).strict()).default([]),
  binds: z.array(bindingSchema).default([]),
  service: z.enum(['primary', 'steam', 'feedwater', 'condensate', 'electrical', 'cooling', 'support']).optional(),
}).strict()

const normalizedSurfaceSchema = z.object({
  schemaVersion: z.literal(1),
  sourceKind: z.literal('penpot'),
  designLibraryId: z.string().min(1),
  designLibraryVersion: z.string().min(1),
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1).optional(),
  designSize: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }).strict(),
  regions: z.array(z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    role: z.enum(['alarms', 'heat-transfer', 'primary-system', 'secondary-system', 'support-system', 'unit-status']),
    order: z.number().int().nonnegative().optional(),
  }).strict()).min(1),
  lenses: z.array(z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    description: z.string().min(1).optional(),
    lens: z.unknown().optional(),
  }).strict()).default([]),
  widgets: z.array(widgetSchema).min(1),
  paths: z.array(pathSchema).default([]),
}).strict()

export const normalizePenpotDesignSource = (payload: unknown): NormalizedDesignSurface =>
  normalizedSurfaceSchema.parse(payload) as NormalizedDesignSurface
