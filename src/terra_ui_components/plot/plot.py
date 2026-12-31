import importlib.metadata
import json
from collections.abc import Mapping
from typing import Any

import traitlets

from ..base import TerraBaseWidget

try:
    __version__ = importlib.metadata.version("terra_ui_components")
except importlib.metadata.PackageNotFoundError:
    __version__ = "unknown"


class TerraPlot(TerraBaseWidget):
    """Jupyter anywidget wrapper for the ``<terra-plot>`` web component."""

    _esm = TerraBaseWidget.get_autoloader() + """
    const DEFAULTED_PROPS = new Set(['colors', 'webglThreshold'])
    const SYNCED_PROPS = [
        'data',
        'layout',
        'config',
        'tools',
        'plotTitle',
        'xTitle',
        'yTitle',
        'showLegend',
        'colors',
        'webglThreshold',
        'fill',
        'accessibleLabel',
    ]

    function applyModelProp(component, model, propName, initialDefaults) {
        const value = model.get(propName)
        if (value !== null && value !== undefined) {
            component[propName] = value
            return
        }

        if (DEFAULTED_PROPS.has(propName)) {
            if (initialDefaults[propName] !== undefined) {
                component[propName] = initialDefaults[propName]
            }
            return
        }

        component[propName] = undefined
    }

    function render({ model, el }) {
        const component = document.createElement('terra-plot')
        const initialDefaults = {}

        customElements.whenDefined('terra-plot').then(() => {
            const probe = document.createElement('terra-plot')
            for (const propName of DEFAULTED_PROPS) {
                initialDefaults[propName] = probe[propName]
                const value = model.get(propName)
                if (value === null || value === undefined) {
                    component[propName] = initialDefaults[propName]
                }
            }
        })

        for (const propName of SYNCED_PROPS) {
            applyModelProp(component, model, propName, initialDefaults)
            model.on(`change:${propName}`, () => {
                applyModelProp(component, model, propName, initialDefaults)
            })
        }

        component.addEventListener('terra-plot-relayout', (e) => {
            model.set('relayout', e.detail ?? {})
            model.save_changes()
        })

        component.addEventListener('terra-plot-click', (e) => {
            model.set('click', e.detail ?? {})
            model.save_changes()
        })

        component.addEventListener('terra-plot-select', (e) => {
            model.set('selection', e.detail ?? {})
            model.save_changes()
        })

        el.appendChild(component)
    }

    export default { render }
    """

    data = traitlets.List(trait=traitlets.Dict(), default_value=[]).tag(sync=True)
    layout = traitlets.Dict(allow_none=True, default_value=None).tag(sync=True)
    config = traitlets.Dict(allow_none=True, default_value=None).tag(sync=True)
    tools = traitlets.Any(allow_none=True, default_value=None).tag(sync=True)
    plotTitle = traitlets.Unicode(allow_none=True, default_value=None).tag(sync=True)
    xTitle = traitlets.Unicode(allow_none=True, default_value=None).tag(sync=True)
    yTitle = traitlets.Unicode(allow_none=True, default_value=None).tag(sync=True)
    showLegend = traitlets.Bool(allow_none=True, default_value=None).tag(sync=True)
    colors = traitlets.List(
        trait=traitlets.Unicode(), allow_none=True, default_value=None
    ).tag(sync=True)
    webglThreshold = traitlets.Int(allow_none=True, default_value=None).tag(sync=True)
    fill = traitlets.Bool(default_value=False).tag(sync=True)
    accessibleLabel = traitlets.Unicode(allow_none=True, default_value=None).tag(
        sync=True
    )

    relayout = traitlets.Dict(default_value={}).tag(sync=True)
    click = traitlets.Dict(default_value={}).tag(sync=True)
    selection = traitlets.Dict(default_value={}).tag(sync=True)

    @classmethod
    def from_plotly(cls, figure: Any, **kwargs: Any) -> "TerraPlot":
        """Construct a ``TerraPlot`` from a ``plotly.graph_objects.Figure``, dict, or JSON string."""
        if isinstance(figure, str):
            payload = json.loads(figure)
        elif isinstance(figure, Mapping):
            payload = dict(figure)
        elif callable(getattr(figure, "to_json", None)):
            payload = json.loads(figure.to_json())
        elif callable(getattr(figure, "to_dict", None)):
            payload = dict(figure.to_dict())
        else:
            raise TypeError(
                "Expected a plotly.graph_objects.Figure, dict, or JSON string"
            )

        if not isinstance(payload, Mapping):
            raise TypeError("Plotly figure JSON must decode to an object")

        init_kwargs: dict[str, Any] = {
            "data": list(payload.get("data") or []),
        }
        if isinstance(payload.get("layout"), Mapping):
            init_kwargs["layout"] = dict(payload["layout"])
        if isinstance(payload.get("config"), Mapping):
            init_kwargs["config"] = dict(payload["config"])

        init_kwargs.update(kwargs)
        return cls(**init_kwargs)
