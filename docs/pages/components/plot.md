---
meta:
    title: Plot
    description: Interactive time-series, bar, and scatter visualizations backed by a lazy-loaded custom Plotly.js bundle.
layout: component
---

The `<terra-plot>` component renders interactive time-series, bar, and scatter visualizations using a lazy-loaded custom Plotly.js bundle (`scatter`, `scattergl`, `bar`). Plotly is not downloaded or parsed until a `<terra-plot>` element actually renders data.

## Examples

### Time-Series Plot

Pass multi-series data via the `data` property along with convenience title and legend attributes.

```html:preview
<terra-plot
    id="ts-plot"
    plot-title="Global Surface Temperature Anomaly"
    x-title="Date"
    y-title="Anomaly (°C)"
    show-legend
></terra-plot>

<script>
    const tsPlot = document.getElementById('ts-plot')
    tsPlot.data = [
        {
            name: 'Northern Hemisphere',
            x: ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01'],
            y: [0.82, 0.91, 1.04, 0.96, 1.12],
        },
        {
            name: 'Southern Hemisphere',
            x: ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01'],
            y: [0.54, 0.61, 0.58, 0.67, 0.72],
        },
    ]
</script>
```

### Bar Chart

Set `type: 'bar'` on traces and configure `barmode` (`'group'`, `'stack'`, `'overlay'`, `'relative'`) via `layout`.

```html:preview
<terra-plot
    id="bar-plot"
    plot-title="Monthly Precipitation"
    x-title="Month"
    y-title="mm / day"
    show-legend
></terra-plot>

<script>
    const barPlot = document.getElementById('bar-plot')
    barPlot.layout = { barmode: 'group' }
    barPlot.data = [
        {
            type: 'bar',
            name: '2025',
            x: ['Jan', 'Feb', 'Mar', 'Apr'],
            y: [3.2, 2.8, 3.6, 4.1],
        },
        {
            type: 'bar',
            name: '2026',
            x: ['Jan', 'Feb', 'Mar', 'Apr'],
            y: [3.9, 3.1, 4.0, 4.4],
        },
    ]
</script>
```

### Scatter Plot & Automatic WebGL

Small/medium scatter plots render as crisp SVG (`scatter`). Once a trace reaches `webgl-threshold` (default `10000`), `<terra-plot>` automatically promotes it to GPU-accelerated `scattergl`.

```html:preview
<terra-plot
    id="scatter-plot"
    plot-title="AOD vs. Cloud Fraction (Auto WebGL)"
    x-title="Cloud Fraction"
    y-title="Aerosol Optical Depth"
    webgl-threshold="500"
></terra-plot>

<script>
    const scatterPlot = document.getElementById('scatter-plot')
    const count = 600
    const x = Array.from({ length: count }, (_, i) => Number((i / count).toFixed(3)))
    const y = x.map(v => Number((0.15 + 0.6 * v + Math.sin(v * 20) * 0.08).toFixed(3)))

    scatterPlot.data = [
        {
            type: 'scatter',
            mode: 'markers',
            name: 'Observations',
            x,
            y,
            marker: { size: 5, opacity: 0.7 },
        },
    ]
</script>
```

### Slotted JSON Configuration

Author declarative charts directly in HTML with a `<script type="application/json">` child—no attribute quote escaping required. Explicit attributes or properties override slotted defaults.

> **Note:** Slotted JSON updates on `slotchange` (when the `<script>` node is added or replaced), not when its `textContent` is mutated in place. For dynamic updates, set `.data` / `.layout` properties or call imperative methods; setting `.data = []` falls back to slotted JSON defaults, so call `clearTraces()` to clear a slotted plot.

```html:preview
<terra-plot plot-title="Seasonal Ozone" x-title="Season" y-title="DU">
    <script type="application/json">
        {
            "data": [
                {
                    "type": "bar",
                    "name": "Column O3",
                    "x": ["DJF", "MAM", "JJA", "SON"],
                    "y": [295, 318, 302, 284]
                }
            ],
            "layout": { "showlegend": false }
        }
    </script>
</terra-plot>
```

### Declarative Tools, Events & Imperative Controls

Choose modebar tools declaratively with `tools`, listen for `terra-plot-*` events, and drive the chart programmatically via imperative methods.

```html:preview
<terra-plot
    id="interactive-plot"
    plot-title="Interactive Controls"
    tools="pan, box-zoom, box-select, reset-view, download"
    show-legend
></terra-plot>

<div style="display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.75rem;">
    <terra-button id="btn-toggle">Toggle Trace 2</terra-button>
    <terra-button id="btn-zoom">Zoom X [1, 3]</terra-button>
    <terra-button id="btn-reset">Reset View</terra-button>
    <terra-button id="btn-png">Download PNG</terra-button>
    <terra-button id="btn-csv">Download CSV</terra-button>
</div>
<pre id="event-log" style="margin-top: 0.5rem; font-size: 0.85rem; white-space: pre-wrap; overflow-wrap: anywhere;"></pre>

<script>
    const plot = document.getElementById('interactive-plot')
    const log = document.getElementById('event-log')
    let trace2Visible = true

    plot.data = [
        { name: 'Series A', mode: 'lines+markers', x: [0, 1, 2, 3, 4], y: [10, 18, 14, 24, 20] },
        { name: 'Series B', mode: 'lines+markers', x: [0, 1, 2, 3, 4], y: [6, 11, 16, 13, 19] },
    ]

    for (const eventName of ['terra-plot-ready', 'terra-plot-relayout', 'terra-plot-click', 'terra-plot-select']) {
        plot.addEventListener(eventName, (e) => {
            log.textContent = `${eventName}: ${JSON.stringify(e.detail)}`
        })
    }

    document.getElementById('btn-toggle').addEventListener('click', () => {
        trace2Visible = !trace2Visible
        plot.setTraceVisibility(1, trace2Visible ? true : 'legendonly')
    })
    document.getElementById('btn-zoom').addEventListener('click', () => plot.setAxisRange('x', [1, 3]))
    document.getElementById('btn-reset').addEventListener('click', () => plot.resetView())
    document.getElementById('btn-png').addEventListener('click', () => plot.downloadImage({ filename: 'terra-plot' }))
    document.getElementById('btn-csv').addEventListener('click', () => plot.downloadCsv('terra-plot.csv'))
</script>
```

### Filling a Container

Add the `fill` attribute so `<terra-plot>` stretches to fill an explicitly sized parent instead of keeping a `16 / 9` aspect ratio.

```html:preview
<div style="height: 260px; border: 1px dashed var(--terra-color-carbon-30); padding: 0.25rem;">
    <terra-plot id="fill-plot" fill plot-title="Container-Filled Plot"></terra-plot>
</div>

<script>
    document.getElementById('fill-plot').data = [
        { name: 'Signal', x: [1, 2, 3, 4, 5], y: [2, 5, 3, 7, 4] },
    ]
</script>
```

### Jupyter Notebook Usage

Use `TerraPlot` directly in Python or pass any `plotly.graph_objects.Figure` (or `fig.to_dict()` / `fig.to_json()`) to `TerraPlot.from_plotly(...)`.

```python
import plotly.express as px
from terra_ui_components import TerraPlot

fig = px.line(x=[1, 2, 3, 4], y=[10, 15, 13, 17], title="Jupyter Plot")
widget = TerraPlot.from_plotly(fig, tools=["pan", "box-zoom", "reset-view", "download"])
widget
```

[component-metadata:terra-plot]
