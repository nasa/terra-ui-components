import os
from types import SimpleNamespace

import pytest

from terra_ui_components.earthdata_login import TerraEarthdataLogin
from terra_ui_components.earthdata_login import earthdata_login as edl_module
from terra_ui_components.earthdata_login.earthdata_login import AuthStatus


@pytest.fixture
def make_widget(monkeypatch):
    """Build an isolated TerraEarthdataLogin that never reads ~/.netrc or hits the network."""
    monkeypatch.delenv("EARTHDATA_TOKEN", raising=False)

    def _make(*, authenticated=True, login_side_effect=None, **kwargs):
        calls = []

        def fake_login(*, strategy):
            calls.append(strategy)
            if login_side_effect is not None:
                raise login_side_effect
            return SimpleNamespace(authenticated=authenticated)

        monkeypatch.setattr(edl_module.earthaccess, "login", fake_login)
        widget = TerraEarthdataLogin(username="", password="", **kwargs)
        return widget, calls

    return _make


class TestAuthStateMachine:
    def test_setting_bearer_token_authenticates_with_earthaccess(self, make_widget):
        widget, login_calls = make_widget(authenticated=True)

        widget.bearerToken = "tok-123"

        assert os.environ["EARTHDATA_TOKEN"] == "tok-123"
        assert login_calls == ["environment"]
        assert widget.authStatus == AuthStatus.AUTHENTICATED
        assert widget.is_authenticated is True

    def test_clearing_bearer_token_resets_auth_state_and_env(self, make_widget):
        widget, _ = make_widget(authenticated=True)
        widget.bearerToken = "tok-123"

        widget.bearerToken = ""

        assert widget.authStatus == AuthStatus.UNAUTHENTICATED
        assert widget.is_authenticated is False
        assert "EARTHDATA_TOKEN" not in os.environ

    def test_failed_earthaccess_login_marks_error_state(self, make_widget):
        widget, _ = make_widget(authenticated=False)

        widget.bearerToken = "bad-token"

        assert widget.authStatus == AuthStatus.ERROR
        assert widget.is_authenticated is False
