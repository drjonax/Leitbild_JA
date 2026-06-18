# Leitbild Penpot Plugin

This plugin annotates Penpot shapes using the `LB|...` naming contract and exports
normalized process-surface JSON payloads used by Leitbild.

## Local development

```bash
cd penpot-plugin
bun install
bun run dev
```

In Penpot Plugin Manager install:

- `http://127.0.0.1:4400/manifest.json`

## Recommended install mode (safer)

Build and serve immutable artifacts from `dist`:

```bash
cd penpot-plugin
bun run build
bunx http-server dist -p 4400 --cors
```

Then install:

- `http://127.0.0.1:4400/manifest.json`

## Simplest setup (single URL, recommended)

This avoids cross-origin/CORS issues by serving plugin assets and proxying Leitbild API under one origin.

1) Build plugin:

```bash
cd penpot-plugin
bun run build
```

2) Start gateway (serves `dist` + proxies `/api`, `/.well-known`, `/map`, `/health` to Leitbild at `http://127.0.0.1:3000`):

```bash
bun run serve:gateway
```

3) Expose one tunnel:

```bash
cloudflared tunnel --url http://127.0.0.1:4410
```

4) In Penpot Plugin Manager install:

- `https://<your-quick-tunnel>.trycloudflare.com/manifest.json`

5) In plugin Live Preview:

- `baseUrl` should be the **same tunnel origin** (`https://<your-quick-tunnel>.trycloudflare.com`)
- Then click `Discover from Leitbild`.

### One-command automation

From repository root:

```bash
bun run penpot-plugin:connect
```

This command:

- builds plugin `dist`
- starts local gateway on `4410`
- starts one Cloudflare quick tunnel to the gateway
- prints:
  - plugin install URL (`.../manifest.json`)
  - plugin `baseUrl` (same tunnel origin)

#### Use named tunnel instead of quick tunnel

If quick tunnel is blocked in your network, run the same command in named mode:

```bash
PENPOT_TUNNEL_MODE=named \
PENPOT_NAMED_TUNNEL_NAME=<your-tunnel-name> \
PENPOT_PUBLIC_BASE_URL=https://<your-public-hostname> \
bun run penpot-plugin:connect
```

Or with a tunnel token:

```bash
PENPOT_TUNNEL_MODE=named \
PENPOT_NAMED_TUNNEL_TOKEN=<token> \
PENPOT_PUBLIC_BASE_URL=https://<your-public-hostname> \
bun run penpot-plugin:connect
```

Notes:

- Named tunnel ingress must route your hostname to `http://127.0.0.1:4410`.
- `PENPOT_PUBLIC_BASE_URL` is used to print install/base URLs.

## Current MVP behavior

- Inspect the selected shape and parse any `LB|...` annotation.
- Apply annotation text to the selected shape name.
- Validate/export from selected `LB|surface|...` root.
- Push/clear live preview against a running Leitbild control instance.

## Annotation examples

- Surface: `LB|surface|id=unit-overview|library=ops-library-a|version=1.0.0`
- Widget: `LB|widget|id=sg-a|type=heatExchanger|component=sgA`
- Path: `LB|path|id=primary-hot-leg-a|from=reactor-vessel.hotLegA|to=sg-a.primaryIn|connection=rcs-hot-leg-a`

Widget child port layers should use `port/<name>`.

## Push Live Preview

The plugin UI includes a **Live Preview** section with:

- Leitbild base URL
- Push target mode (`Design Preview surface` or `Current surface id`)
- Control instance id
- System id
- Surface id (optional; defaults to selected surface id)
- Design library id (optional; defaults to selected surface library)
- Idempotency key (optional)

### Push

`Push live preview` validates the selected `LB|surface|...` root, builds a `NormalizedDesignSurface`, and sends:

- `POST /api/control-instances/{id}/process-surface-preview`

Payload:

```json
{
  "systemId": "unit-1",
  "surfaceId": "unit-overview",
  "designLibraryId": "ops-library-a",
  "surface": { "...normalized surface..." }
}
```

When push target mode is `Design Preview surface`, the plugin targets `surfaceId: "design-preview"` and sends a preview-only cloned surface id to avoid accidental overwrite of the current authored surface.

### Clear

`Clear live preview` sends:

- `DELETE /api/control-instances/{id}/process-surface-preview`

Payload:

```json
{
  "systemId": "unit-1",
  "surfaceId": "unit-overview",
  "designLibraryId": "ops-library-a"
}
```

### Required server env for preview writes

- `LEITBILD_ENABLE_SURFACE_PREVIEW_PUSH=true`
- `LEITBILD_SURFACE_PREVIEW_ALLOWED_HOSTS=<comma-separated-hosts>`

Optional:

- `LEITBILD_SURFACE_PREVIEW_MAX_BODY_BYTES`
- `LEITBILD_SURFACE_PREVIEW_TTL_MS`
- `LEITBILD_SURFACE_PREVIEW_MAX_ENTRIES`
- `LEITBILD_SURFACE_PREVIEW_MAX_ENTRIES_PER_CONTROL_INSTANCE`
- `LEITBILD_SURFACE_PREVIEW_MAX_LIBRARIES_PER_SURFACE`
- `LEITBILD_SURFACE_PREVIEW_IDEMPOTENCY_TTL_MS`
- `LEITBILD_SURFACE_PREVIEW_IDEMPOTENCY_MAX_ENTRIES_PER_CONTROL_INSTANCE`
- `LEITBILD_PREVIEW_ALLOW_UNKNOWN_LIBRARIES=true`

## Security notes

- The plugin uses least-privilege permissions:
  - `content:read`
  - `content:write`
  - `allow:downloads`
- Do not install plugin manifests from untrusted URLs.
- Prefer serving signed/versioned build artifacts over dev-server endpoints.
- Preview writes are development-gated and unauthenticated by default; do not expose enabled preview endpoints on untrusted networks.
