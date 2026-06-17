# Penpot to Leitbild Integration Plan (Hardened)

## Goal
Use Penpot as visual ground truth for `process-plant` `unit-overview` in Halden, while preserving Leitbild simulation truth (`componentId`, `connectionId`, `variablePath`) and enforcing explicit failures on semantic mismatch.

## Scope
- First object: `plant:halden-a1` in `halden-process-plant-demo`.
- First library: `ops-library-a`.
- All other units stay on `reference` for controlled A/B rollout.
- Annotation model: visible object naming in design tool + deterministic derivation in exporter.

## Required Naming Convention

Use `LB|...` on top-level design objects (group/shape representing one Leitbild widget or path).

Widgets:
- `LB|widget|id=<widget-id>|type=<widget-type>|component=<component-id>`
- Example: `LB|widget|id=reactor-vessel|type=vessel|component=core`

Paths (piping):
- `LB|path|id=<path-id>|from=<widget-id>.<port>|to=<widget-id>.<port>|connection=<connection-id>`
- Example: `LB|path|id=reactor-vessel.outlet-to-steam-generator-a.inlet|from=reactor-vessel.outlet|to=steam-generator-a.inlet|connection=rcs-hot-leg-a`

## Hybrid Rule (chosen)
- Names hold core IDs/connectivity.
- Exporter deterministically derives fields not encoded in names (`region`, `role`, default bindings where applicable) from canonical Leitbild catalogs/graph data.
- No silent fallback on malformed naming or unresolved semantics.

## Execution Steps

1. Define parser + derivation contract
- Update naming and derivation rules in `docs/process-surface-design-libraries.md`.
- Update `src/packs/process-plant/surfaces/penpot/mapping-contract.ts` to reflect name-first annotations and derivation precedence.

2. Generate canonical catalogs for design
- Use:
  - `scripts/process-plant/dump-semantic-catalog.ts`
  - `scripts/process-plant/dump-widget-catalog.ts`
- Treat generated IDs/paths as authoritative for design annotation and validation.

3. Implement exporter (design tool -> normalized artifact)
- Add script under `scripts/process-plant/` that:
  - parses `LB|widget|...` and `LB|path|...`,
  - validates token grammar,
  - resolves `from`/`to` endpoints and port names,
  - applies deterministic derivation rules,
  - emits `NormalizedDesignSurface` JSON with explicit `designLibraryId` and `designLibraryVersion`.
- Ensure stable ordering for deterministic output.

4. Replace current `ops-library-a` shim with artifact loading
- In `src/packs/process-plant/surfaces/design-sources/registry.ts`:
  - retire authored-to-penpot shim behavior,
  - load normalized artifact from repository,
  - keep normalize -> map -> semantic-validate -> compile pipeline,
  - fail explicitly on missing/invalid artifact or unknown semantics.

5. Fix cache correctness for design-library revisions
- In `src/packs/process-plant/queries/surface-query.ts`, include artifact/library revision token in compiled-surface cache key to avoid stale surfaces after artifact updates.

6. Keep design-library config consistent
- Centralize supported design library IDs to avoid drift between:
  - `src/packs/process-plant/surfaces/design-sources/registry.ts`
  - `src/packs/process-plant/pack.ts`

7. Roll out only to Halden A1 first
- In `src/scenarios/halden-process-plant-demo.scenario.json`, set `designLibraryId: "ops-library-a"` only for `plant:halden-a1`.
- Keep other Halden units on `reference` for parity checks.

8. Verification gates
- Run:
  - `tests/process-surface-penpot-mapper.test.ts`
  - `tests/process-surface-penpot-determinism.test.ts`
  - `tests/process-surface-penpot-semantic-catalog.test.ts`
  - `tests/process-surface-design-library-swap.test.ts`
  - `tests/process-surface-layout.test.ts`
  - `tests/pack-display-protocol.test.ts`
- Add tests for:
  - naming parser validity/invalidity,
  - derivation correctness (`region`/`role`/bindings),
  - endpoint + port resolution failures,
  - cache invalidation on artifact version bump.

9. Acceptance criteria
- `plant:halden-a1` renders `unit-overview` from `ops-library-a`.
- Semantic IDs/binding paths match `reference` semantics.
- Geometry may differ.
- Invalid naming or unresolved semantics fails explicitly.

## Portability Note
The same naming-contract strategy works for Figma: only the exporter adapter changes; normalized schema, mapping, validation, and runtime semantics remain unchanged.

