import { resolve } from 'node:path'

const pluginGatewayPort = Number(process.env.PENPOT_GATEWAY_PORT ?? 4410)
const leitbildApiBase = process.env.LEITBILD_API_BASE_URL ?? 'http://127.0.0.1:3000'
const tunnelMode = process.env.PENPOT_TUNNEL_MODE === 'named' ? 'named' : 'quick'
const namedTunnelName = process.env.PENPOT_NAMED_TUNNEL_NAME
const namedTunnelToken = process.env.PENPOT_NAMED_TUNNEL_TOKEN
const configuredPublicBaseUrl = process.env.PENPOT_PUBLIC_BASE_URL
const workspaceRoot = resolve(import.meta.dir, '..', '..')
const pluginDir = resolve(workspaceRoot, 'penpot-plugin')

const run = async (): Promise<void> => {
  const cloudflaredCommand: string[] = (() => {
    if (tunnelMode === 'named') {
      if (namedTunnelToken !== undefined && namedTunnelToken.trim().length > 0) {
        return ['cloudflared', 'tunnel', 'run', '--token', namedTunnelToken]
      }
      if (namedTunnelName !== undefined && namedTunnelName.trim().length > 0) {
        return ['cloudflared', 'tunnel', 'run', namedTunnelName]
      }
      throw new Error(
        'named tunnel mode requires PENPOT_NAMED_TUNNEL_TOKEN or PENPOT_NAMED_TUNNEL_NAME',
      )
    }
    return ['cloudflared', 'tunnel', '--url', `http://127.0.0.1:${pluginGatewayPort}`]
  })()

  console.info('Building plugin dist...')
  const build = Bun.spawn(['bun', 'run', 'build'], {
    cwd: pluginDir,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const buildExitCode = await build.exited
  const buildOut = await new Response(build.stdout).text()
  const buildErr = await new Response(build.stderr).text()
  if (buildExitCode !== 0) {
    console.error(buildOut)
    console.error(buildErr)
    throw new Error(`plugin build failed with exit code ${buildExitCode}`)
  }

  console.info('Starting local gateway...')
  const gateway = Bun.spawn(['bun', 'run', 'serve:gateway'], {
    cwd: pluginDir,
    env: {
      ...process.env,
      PENPOT_GATEWAY_PORT: String(pluginGatewayPort),
      LEITBILD_API_BASE_URL: leitbildApiBase,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })

  const gatewayReader = gateway.stdout.getReader()
  const gatewayDecoder = new TextDecoder()
  let gatewayReady = false
  let gatewayOutput = ''
  const gatewayWaitDeadline = Date.now() + 10_000
  while (Date.now() < gatewayWaitDeadline) {
    const chunk = await gatewayReader.read()
    if (chunk.done) break
    const text = gatewayDecoder.decode(chunk.value)
    gatewayOutput += text
    process.stdout.write(text)
    if (text.includes('Penpot dev gateway running')) {
      gatewayReady = true
      break
    }
  }
  if (!gatewayReady) {
    gateway.kill()
    throw new Error(`gateway did not start successfully.\n${gatewayOutput}`)
  }

  const printInstructions = (publicBaseUrl: string): void => {
    console.info('\n=== Penpot Connection Ready ===')
    console.info(`Install URL: ${publicBaseUrl}/manifest.json`)
    console.info(`Plugin baseUrl: ${publicBaseUrl}`)
    console.info('\nUse the same public URL for both install and baseUrl.')
    console.info('Press Ctrl+C to stop gateway + tunnel.\n')
  }

  console.info(
    tunnelMode === 'named'
      ? 'Starting cloudflared named tunnel...'
      : 'Starting cloudflared quick tunnel...',
  )
  const cloudflared = Bun.spawn(cloudflaredCommand, {
    cwd: workspaceRoot,
    stdout: 'pipe',
    stderr: 'pipe',
  })

  const tunnelReader = cloudflared.stdout.getReader()
  const tunnelDecoder = new TextDecoder()
  let printed = false
  const urlPattern = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/

  const stopAll = (): void => {
    cloudflared.kill()
    gateway.kill()
  }
  process.on('SIGINT', () => {
    stopAll()
    process.exit(0)
  })
  process.on('SIGTERM', () => {
    stopAll()
    process.exit(0)
  })

  while (true) {
    const chunk = await tunnelReader.read()
    if (chunk.done) break
    const text = tunnelDecoder.decode(chunk.value)
    process.stdout.write(text)
    if (!printed && tunnelMode === 'quick') {
      const matched = text.match(urlPattern)?.[0]
      if (matched) {
        printInstructions(matched)
        printed = true
      }
    }
  }

  const tunnelErr = await new Response(cloudflared.stderr).text()
  if (tunnelErr.trim().length > 0) process.stderr.write(tunnelErr)
  if (!printed && tunnelMode === 'named') {
    if (configuredPublicBaseUrl && configuredPublicBaseUrl.trim().length > 0) {
      printInstructions(configuredPublicBaseUrl)
      printed = true
    } else {
      console.info('\nNamed tunnel started, but PENPOT_PUBLIC_BASE_URL is not set.')
      console.info('Set PENPOT_PUBLIC_BASE_URL to your hostname, for example:')
      console.info('  PENPOT_PUBLIC_BASE_URL=https://penpot-preview.your-domain.tld')
      console.info('Then re-run bun run penpot-plugin:connect\n')
    }
  }
  stopAll()
}

run().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
