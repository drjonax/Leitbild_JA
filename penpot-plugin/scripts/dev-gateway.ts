import { resolve, normalize } from 'node:path'

const gatewayPort = Number(process.env.PENPOT_GATEWAY_PORT ?? 4410)
const pluginDistPath = resolve(import.meta.dir, '..', 'dist')
const leitbildApiBase = process.env.LEITBILD_API_BASE_URL ?? 'http://127.0.0.1:3000'

const staticResponseFor = async (pathname: string): Promise<Response | null> => {
  const normalizedPath = pathname === '/' ? '/index.html' : pathname
  const filePath = normalize(`${pluginDistPath}${normalizedPath}`)
  if (!filePath.startsWith(pluginDistPath)) return new Response('Forbidden', { status: 403 })
  const file = Bun.file(filePath)
  if (!await file.exists()) return null
  const contentType = filePath.endsWith('.html')
    ? 'text/html'
    : filePath.endsWith('.css')
      ? 'text/css'
      : filePath.endsWith('.js')
        ? 'application/javascript'
        : filePath.endsWith('.json')
          ? 'application/json'
          : filePath.endsWith('.svg')
            ? 'image/svg+xml'
            : 'application/octet-stream'
  return new Response(file, { headers: { 'Content-Type': contentType } })
}

const shouldProxyToLeitbildApi = (pathname: string): boolean =>
  pathname.startsWith('/api/')
  || pathname.startsWith('/.well-known/')
  || pathname.startsWith('/health')
  || pathname.startsWith('/map/')

const proxyToLeitbildApi = async (request: Request, pathname: string, search: string): Promise<Response> => {
  const url = `${leitbildApiBase}${pathname}${search}`
  const headers = new Headers(request.headers)
  headers.set('host', new URL(leitbildApiBase).host)
  const response = await fetch(url, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer(),
  })
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

Bun.serve({
  port: gatewayPort,
  async fetch(request) {
    const url = new URL(request.url)
    if (shouldProxyToLeitbildApi(url.pathname)) {
      return proxyToLeitbildApi(request, url.pathname, url.search)
    }
    const staticResponse = await staticResponseFor(url.pathname)
    if (staticResponse) return staticResponse
    return new Response('Not found', { status: 404 })
  },
})

console.info(`Penpot dev gateway running on http://127.0.0.1:${gatewayPort}`)
console.info(`- Static plugin origin: ${pluginDistPath}`)
console.info(`- Proxied Leitbild API: ${leitbildApiBase}`)
