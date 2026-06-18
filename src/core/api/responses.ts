export const json = (body: unknown, init?: ResponseInit): Response =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })

export interface ApiErrorBody {
  readonly error: {
    readonly code: string
    readonly message: string
  }
}

export const apiError = (status: number, code: string, message: string): Response =>
  json({ error: { code, message } } satisfies ApiErrorBody, { status })

export class RequestBodyTooLargeError extends Error {
  constructor(readonly sizeBytes: number, readonly maxBytes: number) {
    super(`request body too large: ${sizeBytes} bytes exceeds ${maxBytes} bytes`)
    this.name = 'RequestBodyTooLargeError'
  }
}

export const readJson = async (req: Request): Promise<unknown> => {
  const text = await req.text()
  if (text.trim().length === 0) return {}
  return JSON.parse(text) as unknown
}

export const readJsonLimited = async (req: Request, maxBytes: number): Promise<unknown> => {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new Error(`invalid json body limit: ${maxBytes}`)
  }
  const text = await req.text()
  const size = Buffer.byteLength(text, 'utf8')
  if (size > maxBytes) {
    throw new RequestBodyTooLargeError(size, maxBytes)
  }
  if (text.trim().length === 0) return {}
  return JSON.parse(text) as unknown
}
