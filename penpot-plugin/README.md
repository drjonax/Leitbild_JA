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

## Current MVP behavior

- Inspect the selected shape and parse any `LB|...` annotation.
- Apply annotation text to the selected shape name.
- Validate/export from selected `LB|surface|...` root.

## Annotation examples

- Surface: `LB|surface|id=unit-overview|library=ops-library-a|version=1.0.0`
- Widget: `LB|widget|id=sg-a|type=heatExchanger|component=sgA`
- Path: `LB|path|id=primary-hot-leg-a|from=reactor-vessel.hotLegA|to=sg-a.primaryIn|connection=rcs-hot-leg-a`

Widget child port layers should use `port/<name>`.

## Security notes

- The plugin uses least-privilege permissions:
  - `content:read`
  - `content:write`
  - `allow:downloads`
- Do not install plugin manifests from untrusted URLs.
- Prefer serving signed/versioned build artifacts over dev-server endpoints.
