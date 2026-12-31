from importlib.metadata import PackageNotFoundError, version
from textwrap import dedent

import anywidget

try:
    PACKAGE_VERSION = version("terra_ui_components")
except PackageNotFoundError:
    # Allows importing directly from `src/` (e.g. via PYTHONPATH) without
    # installed package metadata.
    PACKAGE_VERSION = "latest"


class TerraBaseWidget(anywidget.AnyWidget):
    # Why these markers exist:
    # Importing `terra_ui_components` eagerly loads every widget class, which
    # bakes the default CDN URLs into each widget's `_esm` string before a
    # notebook can call `TerraBaseWidget.set_local_mode(True)`.
    # Wrapping the autoloader snippet with these comments lets `__init__` locate
    # and swap in the right URLs when a widget is actually created—so
    # `set_local_mode(True)` works across all widgets.
    __AUTOLOADER_START = "// terra-autoloader:start"
    __AUTOLOADER_END = "// terra-autoloader:end"

    # If set to True, widgets load styles and the autoloader from a local
    # `npm start` dev server instead of jsDelivr CDN.
    # At the top of your Jupyter Notebook, call: `TerraBaseWidget.set_local_mode(True)`
    use_local = False

    def __init__(self, *args, **kwargs):
        esm = getattr(self, "_esm", None)

        # Re-evaluate the autoloader against the current `use_local` flag.
        # Must happen via `kwargs` before `super().__init__`: `AnyWidget.__init__`
        # creates the synced `_esm` traitlet and then applies `kwargs`, so
        # `setdefault` updates the trait cleanly without shadowing it on
        # `self.__dict__` or clobbering an explicit `_esm` argument.
        if (
            isinstance(esm, str)
            and self.__AUTOLOADER_START in esm
            and self.__AUTOLOADER_END in esm
        ):
            start = esm.index(self.__AUTOLOADER_START)
            end = esm.index(self.__AUTOLOADER_END) + len(self.__AUTOLOADER_END)
            updated_esm = esm[:start] + self.get_autoloader().strip() + esm[end:]
            kwargs.setdefault("_esm", updated_esm)

        super().__init__(*args, **kwargs)

    @classmethod
    def set_local_mode(cls, local=True):
        """Class method to globally set local mode for all Terra widgets"""
        cls.use_local = local

    @classmethod
    def get_autoloader(cls):
        # Allows you to develop the Python widgets against a local JavaScript build.
        cdn_base = (
            f"https://cdn.jsdelivr.net/npm/@nasa-terra/components@{PACKAGE_VERSION}"
        )
        local_base = "http://localhost:4000/dist"

        base_url = local_base if cls.use_local else f"{cdn_base}/cdn"

        styles_url = f"{base_url}/themes/horizon.css"
        autoloader_url = f"{base_url}/terra-ui-components-autoloader.js"

        return dedent(f"""
        {cls.__AUTOLOADER_START}

        if (!document.head.querySelector('link[href="{styles_url}"]')) {{
            document.head.append(
                Object.assign(document.createElement('link'), {{
                    rel: 'stylesheet',
                    href: '{styles_url}',
                }})
            );
        }}

        if (!document.head.querySelector('script[src="{autoloader_url}"]')) {{
            document.head.append(
                Object.assign(document.createElement('script'), {{
                    src: '{autoloader_url}',
                    type: 'module',
                }})
            );
        }}

        // The autoloader's MutationObserver watches `document.documentElement`
        // and cannot cross Shadow DOM boundaries (e.g., marimo's `<marimo-anywidget>`).
        // Calling `terraDiscover(el)` triggers `discover()` inside the widget root
        // while keeping the `<script>` tag above so `getBasePath()` still resolves.
        const terraDiscover = root =>
            import('{autoloader_url}')
                .then(mod => mod.discover?.(root))
                .catch(err =>
                    console.error('Failed to discover Terra components:', err)
                );

        {cls.__AUTOLOADER_END}
        """)
