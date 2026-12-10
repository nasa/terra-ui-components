import shutil
import subprocess

import pytest

from terra_ui_components import TerraEarthdataLogin
from terra_ui_components.base import PACKAGE_VERSION, TerraBaseWidget


class _DummyWidget(TerraBaseWidget):
    _esm = (
        TerraBaseWidget.get_autoloader()
        + """
    function render() {}
    export default { render };
    """
    )


@pytest.fixture(autouse=True)
def reset_local_mode():
    TerraBaseWidget.set_local_mode(False)
    yield
    TerraBaseWidget.set_local_mode(False)


class TestTerraBaseWidgetAutoloader:
    def test_uses_cdn_urls_with_package_version_by_default(self):
        widget = _DummyWidget()

        expected_base = (
            f"https://cdn.jsdelivr.net/npm/@nasa-terra/components@{PACKAGE_VERSION}/cdn"
        )
        assert f"{expected_base}/themes/horizon.css" in widget._esm
        assert f"{expected_base}/terra-ui-components-autoloader.js" in widget._esm
        assert "localhost:4000" not in widget._esm

    def test_set_local_mode_takes_effect_after_class_import(self):
        TerraBaseWidget.set_local_mode(True)
        local_widget = _DummyWidget()

        assert "http://localhost:4000/dist/themes/horizon.css" in local_widget._esm
        assert (
            "http://localhost:4000/dist/terra-ui-components-autoloader.js"
            in local_widget._esm
        )
        assert "cdn.jsdelivr.net" not in local_widget._esm

        TerraBaseWidget.set_local_mode(False)
        cdn_widget = _DummyWidget()
        assert "cdn.jsdelivr.net" in cdn_widget._esm
        assert "localhost:4000" not in cdn_widget._esm

    def test_preserves_explicit_esm_kwarg(self):
        TerraBaseWidget.set_local_mode(True)
        custom_esm = "export default { render() {} };"

        widget = _DummyWidget(_esm=custom_esm)

        assert widget._esm == custom_esm

    def test_deduplicates_injected_link_and_script_tags(self):
        for use_local in (False, True):
            TerraBaseWidget.set_local_mode(use_local)
            esm = _DummyWidget()._esm

            assert "document.head.querySelector('link[href=" in esm
            assert "document.head.querySelector('script[src=" in esm

    def test_defines_shadow_dom_discovery_helper_for_active_mode(self):
        cdn_autoloader = (
            f"https://cdn.jsdelivr.net/npm/@nasa-terra/components@{PACKAGE_VERSION}"
            "/cdn/terra-ui-components-autoloader.js"
        )
        local_autoloader = (
            "http://localhost:4000/dist/terra-ui-components-autoloader.js"
        )

        cdn_esm = _DummyWidget()._esm
        assert f"import('{cdn_autoloader}')" in cdn_esm
        assert ".then(mod => mod.discover?.(root))" in cdn_esm
        assert ".catch(err =>" in cdn_esm

        TerraBaseWidget.set_local_mode(True)
        local_esm = _DummyWidget()._esm
        assert f"import('{local_autoloader}')" in local_esm
        assert ".then(mod => mod.discover?.(root))" in local_esm
        assert ".catch(err =>" in local_esm
        assert "cdn.jsdelivr.net" not in local_esm

    @pytest.mark.skipif(shutil.which("node") is None, reason="node not available")
    def test_generated_esm_is_valid_js(self):
        for use_local in (False, True):
            TerraBaseWidget.set_local_mode(use_local)
            for esm in (
                _DummyWidget()._esm,
                TerraEarthdataLogin(username="", password="")._esm,
            ):
                result = subprocess.run(
                    ["node", "--input-type=module", "--check"],
                    input=esm,
                    text=True,
                    capture_output=True,
                    check=False,
                )
                assert result.returncode == 0, result.stderr
