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
   - `bun test tests/pack-display-protocol.test.ts`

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
