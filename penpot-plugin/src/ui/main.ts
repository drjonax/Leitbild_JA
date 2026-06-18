const output = document.querySelector<HTMLPreElement>('#output')
const annotationInput = document.querySelector<HTMLInputElement>('#annotation')
const baseUrlInput = document.querySelector<HTMLInputElement>('#base-url')
const controlInstanceIdInput = document.querySelector<HTMLInputElement>('#control-instance-id')
const systemIdInput = document.querySelector<HTMLInputElement>('#system-id')
const surfaceIdInput = document.querySelector<HTMLInputElement>('#surface-id')
const designLibraryIdInput = document.querySelector<HTMLInputElement>('#design-library-id')
const idempotencyKeyInput = document.querySelector<HTMLInputElement>('#idempotency-key')
const discoverButton = document.querySelector<HTMLButtonElement>('#discover')
const controlInstanceSelect = document.querySelector<HTMLSelectElement>('#control-instance-select')
const systemSelect = document.querySelector<HTMLSelectElement>('#system-select')
const surfaceSelect = document.querySelector<HTMLSelectElement>('#surface-select')
const designLibrarySelect = document.querySelector<HTMLSelectElement>('#design-library-select')
const pushTargetModeSelect = document.querySelector<HTMLSelectElement>('#push-target-mode')
const uiMessageSource = 'leitbild-penpot-ui'
const pluginMessageSource = 'leitbild-penpot-plugin'
const maxRenderedMessageLength = 200_000
const previewConfigStorageKey = 'leitbild:penpot:preview-config:v1'

interface PreviewConfig {
  readonly baseUrl?: string
  readonly controlInstanceId?: string
  readonly systemId?: string
  readonly surfaceId?: string
  readonly designLibraryId?: string
  readonly idempotencyKey?: string
  readonly pushTargetMode?: 'current-surface' | 'design-preview-surface'
}

interface ControlInstanceListResponse {
  readonly controlInstances?: ReadonlyArray<{
    readonly id?: unknown
  }>
}

interface SurfaceListQueryResult {
  readonly designLibraries?: ReadonlyArray<unknown>
  readonly defaultDesignLibraryId?: unknown
  readonly surfaces?: ReadonlyArray<{
    readonly id?: unknown
  }>
}

const post = (message: unknown): void => {
  const payload = (typeof message === 'object' && message !== null)
    ? message as Record<string, unknown>
    : { value: message }
  // Send both plain and tagged formats for Penpot runtime compatibility.
  window.parent.postMessage(payload, '*')
  window.parent.postMessage({
    source: uiMessageSource,
    ...payload,
  }, '*')
}

const render = (message: unknown): void => {
  if (!output) return
  const serialized = JSON.stringify(message, null, 2)
  output.textContent = serialized.length > maxRenderedMessageLength
    ? `${serialized.slice(0, maxRenderedMessageLength)}\n... truncated ...`
    : serialized
}

const setSelectOptions = (
  select: HTMLSelectElement | null,
  options: ReadonlyArray<{ readonly value: string; readonly label: string }>,
  placeholder: string,
): void => {
  if (!select) return
  select.innerHTML = ''
  const placeholderOption = document.createElement('option')
  placeholderOption.value = ''
  placeholderOption.textContent = placeholder
  select.appendChild(placeholderOption)
  for (const option of options) {
    const element = document.createElement('option')
    element.value = option.value
    element.textContent = option.label
    select.appendChild(element)
  }
}

const fetchJsonWithTimeout = async (url: string, init: RequestInit = {}, timeoutMs = 8_000): Promise<unknown> => {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: 'no-store',
    })
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
    return await response.json()
  } finally {
    clearTimeout(timeout)
  }
}

const trimmedValue = (input: HTMLInputElement | null): string | undefined =>
  trimOrUndefined(input?.value)

const baseUrlForDiscovery = (): string => {
  const value = trimmedValue(baseUrlInput)
  if (!value) throw new Error('Base URL is required for discovery.')
  return value.replace(/\/+$/, '')
}

const objectSystemsFromSnapshot = (value: unknown): ReadonlyArray<string> => {
  if (typeof value !== 'object' || value === null) return []
  const snapshot = (value as Record<string, unknown>).snapshot
  if (typeof snapshot !== 'object' || snapshot === null) return []
  const objects = (snapshot as Record<string, unknown>).objects
  if (!Array.isArray(objects)) return []
  const systems = new Set<string>()
  for (const object of objects) {
    if (typeof object !== 'object' || object === null) continue
    const record = object as Record<string, unknown>
    if (record.domain !== 'process-plant') continue
    const domainData = record.domainData
    if (typeof domainData !== 'object' || domainData === null) continue
    const systemId = (domainData as Record<string, unknown>).systemId
    if (typeof systemId === 'string' && systemId.length > 0) systems.add(systemId)
  }
  return [...systems].sort()
}

const parseControlInstanceIds = (value: unknown): ReadonlyArray<string> => {
  if (typeof value !== 'object' || value === null) return []
  const response = value as ControlInstanceListResponse
  const values = response.controlInstances ?? []
  return values
    .map(item => typeof item.id === 'string' ? item.id : null)
    .filter((id): id is string => id !== null)
    .sort()
}

const parseSurfaceListResult = (value: unknown): {
  readonly surfaceIds: ReadonlyArray<string>
  readonly designLibraries: ReadonlyArray<string>
  readonly defaultDesignLibraryId?: string
} => {
  if (typeof value !== 'object' || value === null) {
    return { surfaceIds: [], designLibraries: [] }
  }
  const envelope = value as Record<string, unknown>
  const response = envelope.response
  if (typeof response !== 'object' || response === null) {
    return { surfaceIds: [], designLibraries: [] }
  }
  const responseRecord = response as Record<string, unknown>
  if (responseRecord.ok !== true) {
    return { surfaceIds: [], designLibraries: [] }
  }
  const result = responseRecord.result
  if (typeof result !== 'object' || result === null) {
    return { surfaceIds: [], designLibraries: [] }
  }
  const parsed = result as SurfaceListQueryResult
  const surfaceIds = (parsed.surfaces ?? [])
    .map(item => typeof item.id === 'string' ? item.id : null)
    .filter((id): id is string => id !== null)
    .sort()
  const designLibraries = (parsed.designLibraries ?? [])
    .map(item => typeof item === 'string' ? item : null)
    .filter((id): id is string => id !== null)
    .sort()
  const defaultDesignLibraryId = typeof parsed.defaultDesignLibraryId === 'string'
    ? parsed.defaultDesignLibraryId
    : undefined
  return {
    surfaceIds,
    designLibraries,
    ...(defaultDesignLibraryId === undefined ? {} : { defaultDesignLibraryId }),
  }
}

const discoverControlInstances = async (): Promise<void> => {
  const baseUrl = baseUrlForDiscovery()
  const response = await fetchJsonWithTimeout(`${baseUrl}/api/control-instances`)
  const ids = parseControlInstanceIds(response)
  setSelectOptions(
    controlInstanceSelect,
    ids.map(id => ({ value: id, label: id })),
    'Control instance (optional dropdown)',
  )
  if (controlInstanceIdInput && !trimmedValue(controlInstanceIdInput) && ids.length > 0) {
    controlInstanceIdInput.value = ids[0] ?? ''
  }
}

const discoverSystems = async (controlInstanceId: string): Promise<void> => {
  const baseUrl = baseUrlForDiscovery()
  const snapshot = await fetchJsonWithTimeout(`${baseUrl}/api/control-instances/${encodeURIComponent(controlInstanceId)}/snapshot`)
  const systems = objectSystemsFromSnapshot(snapshot)
  setSelectOptions(
    systemSelect,
    systems.map(systemId => ({ value: systemId, label: systemId })),
    'System id (optional dropdown)',
  )
  if (systemIdInput && !trimmedValue(systemIdInput) && systems.length > 0) {
    systemIdInput.value = systems[0] ?? ''
  }
}

const discoverSurfaces = async (config: {
  readonly controlInstanceId: string
  readonly systemId: string
}): Promise<void> => {
  const baseUrl = baseUrlForDiscovery()
  const result = await fetchJsonWithTimeout(`${baseUrl}/api/control-instances/${encodeURIComponent(config.controlInstanceId)}/queries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      packId: 'process-plant',
      kind: 'process-plant.surfaces.list',
      payload: {
        systemId: config.systemId,
      },
    }),
  })
  const parsed = parseSurfaceListResult(result)
  setSelectOptions(
    surfaceSelect,
    parsed.surfaceIds.map(surfaceId => ({ value: surfaceId, label: surfaceId })),
    'Surface id (optional dropdown)',
  )
  setSelectOptions(
    designLibrarySelect,
    parsed.designLibraries.map(designLibraryId => ({ value: designLibraryId, label: designLibraryId })),
    'Design library (optional dropdown)',
  )
  if (surfaceIdInput && !trimmedValue(surfaceIdInput) && parsed.surfaceIds.length > 0) {
    if (pushTargetModeValue() === 'current-surface') {
      surfaceIdInput.value = parsed.surfaceIds[0] ?? ''
    }
  }
  if (designLibraryIdInput && !trimmedValue(designLibraryIdInput)) {
    designLibraryIdInput.value = parsed.defaultDesignLibraryId ?? parsed.designLibraries[0] ?? ''
  }
}

const discoverAll = async (): Promise<void> => {
  try {
    if (discoverButton) discoverButton.disabled = true
    await discoverControlInstances()
    const controlInstanceId = trimmedValue(controlInstanceIdInput)
    if (!controlInstanceId) {
      render({ type: 'discover', ok: true, warning: 'No control instance selected; pick one to discover systems/surfaces.' })
      return
    }
    await discoverSystems(controlInstanceId)
    const systemId = trimmedValue(systemIdInput)
    if (!systemId) {
      render({ type: 'discover', ok: true, warning: 'No system id discovered; enter it manually.' })
      return
    }
    await discoverSurfaces({
      controlInstanceId,
      systemId,
    })
    persistPreviewConfig()
    render({
      type: 'discover',
      ok: true,
      baseUrl: trimmedValue(baseUrlInput),
      controlInstanceId: trimmedValue(controlInstanceIdInput),
      systemId: trimmedValue(systemIdInput),
      surfaceId: trimmedValue(surfaceIdInput),
      designLibraryId: trimmedValue(designLibraryIdInput),
      pushTargetMode: pushTargetModeValue(),
    })
  } catch (error) {
    render({
      type: 'discover',
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      hint: 'You can still use manual fields if discovery fails (for example due to CORS/network).',
    })
  } finally {
    if (discoverButton) discoverButton.disabled = false
  }
}

const ensurePreviewTargetConfig = async (): Promise<{
  readonly ok: true
} | {
  readonly ok: false
  readonly message: string
}> => {
  const baseUrl = trimmedValue(baseUrlInput)
  if (!baseUrl) {
    return {
      ok: false,
      message: 'Base URL is required. Example: http://127.0.0.1:3000',
    }
  }

  let controlInstanceId = trimmedValue(controlInstanceIdInput)
  let systemId = trimmedValue(systemIdInput)

  if (!controlInstanceId || !systemId) {
    try {
      await discoverControlInstances()
      controlInstanceId = trimmedValue(controlInstanceIdInput)
      if (!controlInstanceId && controlInstanceSelect?.options.length && controlInstanceSelect.options.length > 1) {
        controlInstanceSelect.value = controlInstanceSelect.options[1]?.value ?? ''
        controlInstanceId = trimOrUndefined(controlInstanceSelect.value)
        if (controlInstanceIdInput) controlInstanceIdInput.value = controlInstanceId ?? ''
      }
      if (controlInstanceId) {
        await discoverSystems(controlInstanceId)
        systemId = trimmedValue(systemIdInput)
        if (!systemId && systemSelect?.options.length && systemSelect.options.length > 1) {
          systemSelect.value = systemSelect.options[1]?.value ?? ''
          systemId = trimOrUndefined(systemSelect.value)
          if (systemIdInput) systemIdInput.value = systemId ?? ''
        }
      }
      if (controlInstanceId && systemId) {
        await discoverSurfaces({ controlInstanceId, systemId })
      }
    } catch (error) {
      return {
        ok: false,
        message: `Auto-discovery failed: ${error instanceof Error ? error.message : String(error)}. You can still fill values manually.`,
      }
    }
  }

  controlInstanceId = trimmedValue(controlInstanceIdInput)
  systemId = trimmedValue(systemIdInput)
  if (!controlInstanceId || !systemId) {
    return {
      ok: false,
      message: `Missing required fields: ${[!controlInstanceId ? 'controlInstanceId' : null, !systemId ? 'systemId' : null].filter(Boolean).join(', ')}. Click Discover from Leitbild or enter manually.`,
    }
  }
  return { ok: true }
}

const trimOrUndefined = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

const pushTargetModeValue = (): 'current-surface' | 'design-preview-surface' =>
  pushTargetModeSelect?.value === 'current-surface' ? 'current-surface' : 'design-preview-surface'

const syncPushTargetModeUI = (): void => {
  const mode = pushTargetModeValue()
  if (!surfaceIdInput) return
  if (mode === 'design-preview-surface') {
    surfaceIdInput.value = 'design-preview'
    surfaceIdInput.disabled = true
    if (surfaceSelect) surfaceSelect.disabled = true
    return
  }
  surfaceIdInput.disabled = false
  if (surfaceSelect) surfaceSelect.disabled = false
  if (surfaceIdInput.value === 'design-preview') surfaceIdInput.value = ''
}

const currentPreviewConfig = (): PreviewConfig => {
  const baseUrl = trimOrUndefined(baseUrlInput?.value)
  const controlInstanceId = trimOrUndefined(controlInstanceIdInput?.value)
  const systemId = trimOrUndefined(systemIdInput?.value)
  const surfaceId = trimOrUndefined(surfaceIdInput?.value)
  const designLibraryId = trimOrUndefined(designLibraryIdInput?.value)
  const idempotencyKey = trimOrUndefined(idempotencyKeyInput?.value)
  const pushTargetMode = pushTargetModeValue()
  const config: Record<string, string> = {}
  if (baseUrl !== undefined) config.baseUrl = baseUrl
  if (controlInstanceId !== undefined) config.controlInstanceId = controlInstanceId
  if (systemId !== undefined) config.systemId = systemId
  if (surfaceId !== undefined) config.surfaceId = surfaceId
  if (designLibraryId !== undefined) config.designLibraryId = designLibraryId
  if (idempotencyKey !== undefined) config.idempotencyKey = idempotencyKey
  config.pushTargetMode = pushTargetMode
  return config as PreviewConfig
}

const persistPreviewConfig = (): void => {
  const config = currentPreviewConfig()
  localStorage.setItem(previewConfigStorageKey, JSON.stringify(config))
}

const restorePreviewConfig = (): void => {
  try {
    const raw = localStorage.getItem(previewConfigStorageKey)
    if (!raw) return
    const parsed = JSON.parse(raw) as PreviewConfig
    if (baseUrlInput && typeof parsed.baseUrl === 'string') baseUrlInput.value = parsed.baseUrl
    if (controlInstanceIdInput && typeof parsed.controlInstanceId === 'string') controlInstanceIdInput.value = parsed.controlInstanceId
    if (systemIdInput && typeof parsed.systemId === 'string') systemIdInput.value = parsed.systemId
    if (surfaceIdInput && typeof parsed.surfaceId === 'string') surfaceIdInput.value = parsed.surfaceId
    if (designLibraryIdInput && typeof parsed.designLibraryId === 'string') designLibraryIdInput.value = parsed.designLibraryId
    if (idempotencyKeyInput && typeof parsed.idempotencyKey === 'string') idempotencyKeyInput.value = parsed.idempotencyKey
    if (pushTargetModeSelect && parsed.pushTargetMode === 'current-surface') pushTargetModeSelect.value = 'current-surface'
  } catch {
    // Ignore malformed local config and keep defaults.
  }
}

document.querySelector<HTMLButtonElement>('#inspect')?.addEventListener('click', () => {
  post({ type: 'inspect-selection' })
})

document.querySelector<HTMLButtonElement>('#validate')?.addEventListener('click', () => {
  post({ type: 'validate-surface' })
})

document.querySelector<HTMLButtonElement>('#export')?.addEventListener('click', () => {
  post({ type: 'export-surface' })
})

document.querySelector<HTMLButtonElement>('#annotate')?.addEventListener('click', () => {
  post({ type: 'annotate-selection', value: annotationInput?.value ?? '' })
})

document.querySelector<HTMLButtonElement>('#push-live-preview')?.addEventListener('click', () => {
  void (async () => {
    const ensured = await ensurePreviewTargetConfig()
    if (!ensured.ok) {
      render({
        type: 'push-live-preview',
        ok: false,
        message: ensured.message,
      })
      return
    }
    persistPreviewConfig()
    post({
      type: 'push-live-preview',
      ...currentPreviewConfig(),
    })
  })()
})

document.querySelector<HTMLButtonElement>('#clear-live-preview')?.addEventListener('click', () => {
  persistPreviewConfig()
  post({
    type: 'clear-live-preview',
    ...currentPreviewConfig(),
  })
})

discoverButton?.addEventListener('click', () => {
  void discoverAll()
})

pushTargetModeSelect?.addEventListener('change', () => {
  syncPushTargetModeUI()
  persistPreviewConfig()
})

controlInstanceSelect?.addEventListener('change', () => {
  const value = trimOrUndefined(controlInstanceSelect.value)
  if (controlInstanceIdInput) controlInstanceIdInput.value = value ?? ''
  persistPreviewConfig()
  setSelectOptions(systemSelect, [], 'System id (optional dropdown)')
  setSelectOptions(surfaceSelect, [], 'Surface id (optional dropdown)')
  setSelectOptions(designLibrarySelect, [], 'Design library (optional dropdown)')
  if (value) {
    void discoverSystems(value).catch(error => {
      render({ type: 'discover', ok: false, message: error instanceof Error ? error.message : String(error) })
    })
  }
})

systemSelect?.addEventListener('change', () => {
  const controlInstanceId = trimOrUndefined(controlInstanceIdInput?.value)
  const value = trimOrUndefined(systemSelect.value)
  if (systemIdInput) systemIdInput.value = value ?? ''
  persistPreviewConfig()
  setSelectOptions(surfaceSelect, [], 'Surface id (optional dropdown)')
  setSelectOptions(designLibrarySelect, [], 'Design library (optional dropdown)')
  if (controlInstanceId && value) {
    void discoverSurfaces({
      controlInstanceId,
      systemId: value,
    }).catch(error => {
      render({ type: 'discover', ok: false, message: error instanceof Error ? error.message : String(error) })
    })
  }
})

surfaceSelect?.addEventListener('change', () => {
  const value = trimOrUndefined(surfaceSelect.value)
  if (surfaceIdInput && pushTargetModeValue() === 'current-surface') surfaceIdInput.value = value ?? ''
  persistPreviewConfig()
})

designLibrarySelect?.addEventListener('change', () => {
  const value = trimOrUndefined(designLibrarySelect.value)
  if (designLibraryIdInput) designLibraryIdInput.value = value ?? ''
  persistPreviewConfig()
})

for (const input of [
  baseUrlInput,
  controlInstanceIdInput,
  systemIdInput,
  surfaceIdInput,
  designLibraryIdInput,
  idempotencyKeyInput,
]) {
  input?.addEventListener('change', () => {
    persistPreviewConfig()
  })
}

restorePreviewConfig()
syncPushTargetModeUI()
if (baseUrlInput && !trimmedValue(baseUrlInput)) {
  baseUrlInput.value = window.location.origin
}

window.addEventListener('message', event => {
  const direct = event.data as Record<string, unknown> | null
  const payload = direct && typeof direct === 'object' && 'pluginMessage' in direct
    ? direct.pluginMessage
    : direct
  if (typeof payload !== 'object' || payload === null) return
  const source = (payload as Record<string, unknown>).source
  if (source === pluginMessageSource) {
    render((payload as Record<string, unknown>).payload)
    return
  }
  // Also accept plain payloads from penpot.ui.sendMessage.
  render(payload)
})
