<script lang="ts">
  import type { OperationalObject } from '../../core/model/index.ts'

  interface Props {
    readonly object: OperationalObject
    readonly close: () => void
    readonly title?: string
  }

  let { object, close, title = 'Display' }: Props = $props()
</script>

<div class="pack-display-modal">
  <header>
    <strong>{title}</strong>
    <button type="button" aria-label="Close display" onclick={close}>×</button>
  </header>
  <div class="pack-display-body">
    <p>No renderer is registered yet for {object.label}.</p>
  </div>
</div>
