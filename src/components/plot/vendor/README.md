# Custom Plotly.js Vendor Bundle

This directory contains the prebuilt custom Plotly.js bundle used by `<terra-plot>`:

- `plotly-terra.min.js` — Custom minified Plotly.js `v4.3.0` UMD bundle compiled with `--traces scatter,scattergl,bar`.
- `plotly-terra.min.d.ts` — Local TypeScript declaration for the vendored UMD module so published `dist/` declarations do not depend on `@types/plotly.js-dist-min`.

## When `scripts/build-plotly-bundle.js` Is Used

`scripts/build-plotly-bundle.js` is **manual-only**. It is **not** invoked by `npm run build`, `npm start`, `npm test`, or CI. Normal builds bundle the checked-in `plotly-terra.min.js` file directly via lazy `import('./vendor/plotly-terra.min.js')` in `src/components/plot/plot.service.ts`.

Run the rebuild script only when you intentionally want to:

1. **Upgrade Plotly.js** to a newer release tag.
2. **Add or remove supported trace types** compiled into the custom bundle.

## Rebuilding the Bundle

See Plotly's [Custom Bundle guide](https://github.com/plotly/plotly.js/blob/main/CUSTOM_BUNDLE.md) for available trace modules and `custom-bundle` CLI flags.

Rebuild the currently pinned release (`v4.3.0`) by cloning `plotly/plotly.js` into a temporary directory:

```bash
node scripts/build-plotly-bundle.js
```

Upgrade to a specific Plotly.js release tag (also update the default `PLOTLY_VERSION` in `scripts/build-plotly-bundle.js` when committing an upgrade):

```bash
PLOTLY_VERSION=v4.4.0 node scripts/build-plotly-bundle.js
```

Reuse an existing local checkout of `plotly/plotly.js` (with dependencies already installed) instead of cloning:

```bash
PLOTLY_REPO_DIR=/path/to/plotly.js node scripts/build-plotly-bundle.js
```

## Keeping Supported Trace Types in Sync

If you change `--traces` in `scripts/build-plotly-bundle.js`, also update:

- `SUPPORTED_TRACE_TYPES` (and `resolveTraceType` if needed) in `src/components/plot/plot.adapter.ts`
- `PlotTraceType` in `src/components/plot/plot.types.ts`
