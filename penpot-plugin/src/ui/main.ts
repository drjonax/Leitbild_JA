const output = document.querySelector<HTMLPreElement>('#output')
const annotationInput = document.querySelector<HTMLInputElement>('#annotation')
const uiMessageSource = 'leitbild-penpot-ui'
const pluginMessageSource = 'leitbild-penpot-plugin'
const maxRenderedMessageLength = 200_000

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
