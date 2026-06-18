# Process Surface Design Libraries

This document describes the Penpot-to-Leitbild process-surface workflow with simulation-owned semantics.

## Simulation-First Rules

- Simulation model identifiers are canonical:
  - `componentId` must exist in active process graph components.
  - `connectionId` must exist in active process graph links.
  - `variablePath` must exist in active process graph variables.
- UI design libraries are visual-only. Swapping `designLibraryId` must not change semantic IDs or binding paths.
- Queries remain read-only. Display generation and rendering must not create simulation mutation paths.

## Supported Process Surface Libraries

- `reference`: authored TypeScript surface definitions.
- `ops-library-a`: generated from normalized Penpot-like source through deterministic mapper/validation.

## Penpot Annotation Contract

Primary annotations are visible layer names:

- Surface root: `LB|surface|id=<surface-id>|library=<design-library-id>|version=<artifact-version>`
- Widget layer: `LB|widget|id=<widget-id>|type=<widget-type>|component=<component-id[,component-id...]>`
- Path layer: `LB|path|id=<path-id>|from=<widget-id>.<port>|to=<widget-id>.<port>|connection=<connection-id>`
- Widget ports as child layers: `port/<name>`
- Optional widget bind overrides as child layers: `bind/<key>` plus `metadata.variablePath`

Shared metadata keys remain supported for migration and explicit overrides:

- `leitbild.componentId`
- `leitbild.connectionId` (paths)
- `leitbild.variablePath` (bindings)
- `leitbild.region`
- `leitbild.role`

Unknown semantic references are rejected.

Use the shared parser in code: `parseLbName()`.

Dump the active graph’s allowed ids for Penpot authoring:

```bash
bun scripts/process-plant/dump-semantic-catalog.ts --format text
bun scripts/process-plant/dump-semantic-catalog.ts --out docs/assets/process-plant-semantic-catalog.json
```

Dump available process-surface widget types and authored widgets:

```bash
bun scripts/process-plant/dump-widget-catalog.ts --format text
bun scripts/process-plant/dump-widget-catalog.ts --surface-id unit-overview --design-library-id reference --format text
bun scripts/process-plant/dump-widget-catalog.ts --out docs/assets/process-plant-widget-catalog.json
```

## MCP Setup Verification

Use the verification script:

```bash
LEITBILD_MCP_DESCRIPTORS_PATH="/absolute/path/to/mcps" bun scripts/process-plant/verify-penpot-mcp.ts
```

Expected output:

- At least one Penpot MCP server directory is found.
- Penpot server has one or more tool descriptor JSON files.

## Design-to-Code Flow

1. Annotate Penpot layers with `LB|...` names.
2. Export normalized payload from the plugin (`buildNormalizedSurfaceFromDocument`).
3. Normalize payload (`normalizePenpotDesignSource`).
4. Generate process surface (`generateProcessSurfaceFromPenpotSource`).
5. Validate semantic references against active graph.
6. Compile and query through `process-plant.surface.*` APIs.
7. Run tests:
   - `bun test tests/process-surface-penpot-*`
   - `bun test tests/process-surface-design-library-swap.test.ts`
   - `bun test tests/process-surface-preview-overrides.test.ts`
   - `bun test tests/pack-display-protocol.test.ts`

## Live Preview Flow (Dev Only)

Live preview lets Penpot push a temporary process-surface override to one control instance without changing committed artifacts.

- API:
  - `POST /api/control-instances/{id}/process-surface-preview`
  - `DELETE /api/control-instances/{id}/process-surface-preview`
- Scope key: `controlInstanceId + systemId + surfaceId + designLibraryId`
- Precedence: preview override (if present) -> artifact/reference resolution fallback
- Lifetime: in-memory with TTL and lifecycle cleanup on control-instance reset/delete

### Important value-integrity rule

Preview only swaps surface geometry/bind mappings. Displayed values continue to come from runtime process simulation snapshots (`process-plant.surface.snapshot`) through bound variable paths.

### Required env gates

- `LEITBILD_ENABLE_SURFACE_PREVIEW_PUSH=true`
- `LEITBILD_SURFACE_PREVIEW_ALLOWED_HOSTS=<comma-separated-hosts>`

Optional controls:

- `LEITBILD_SURFACE_PREVIEW_MAX_BODY_BYTES`
- `LEITBILD_SURFACE_PREVIEW_TTL_MS`
- `LEITBILD_SURFACE_PREVIEW_MAX_ENTRIES`
- `LEITBILD_SURFACE_PREVIEW_MAX_ENTRIES_PER_CONTROL_INSTANCE`
- `LEITBILD_SURFACE_PREVIEW_MAX_LIBRARIES_PER_SURFACE`
- `LEITBILD_SURFACE_PREVIEW_IDEMPOTENCY_TTL_MS`
- `LEITBILD_SURFACE_PREVIEW_IDEMPOTENCY_MAX_ENTRIES_PER_CONTROL_INSTANCE`
- `LEITBILD_PREVIEW_ALLOW_UNKNOWN_LIBRARIES=true`

## Tooling

- Sync plugin catalog from reference graph/surfaces:

```bash
bun run process-plant:sync-penpot-plugin-catalog
```

- Validate exported design artifact:

```bash
bun run process-plant:validate-design-artifact -- "path/to/surface.json"
```

- Bootstrap first-pass design artifacts from authored reference surfaces:

```bash
bun run process-plant:bootstrap-design-artifact
```

## Safe Rollout

- Keep generation disabled by default until parity and performance checks pass.
- Unknown `designLibraryId` fails explicitly.
- Cache and local layout storage are scoped by `designLibraryId`.
