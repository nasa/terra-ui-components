from __future__ import annotations

import asyncio
import os
from contextlib import contextmanager
from types import SimpleNamespace

import pytest

from terra_ui_components import AuthStatus, TerraEarthdataLogin
from terra_ui_components.earthdata_login import earthdata_login as edl_module


@pytest.fixture
def captured_statuses(monkeypatch):
    """Capture initial and updated Markdown status messages emitted by display()."""
    messages: list[str] = []

    class _FakeDisplayHandle:
        def update(self, obj):
            messages.append(getattr(obj, "data", str(obj)))

    def fake_display(obj, *, display_id=False):
        messages.append(getattr(obj, "data", str(obj)))
        return _FakeDisplayHandle() if display_id else None

    monkeypatch.setattr(edl_module, "display", fake_display)
    return messages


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

        monkeypatch.setattr(
            edl_module, "earthaccess", SimpleNamespace(login=fake_login)
        )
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

    def test_earthaccess_login_exception_marks_error_state(self, make_widget):
        widget, _ = make_widget(login_side_effect=RuntimeError("EDL 503 unavailable"))

        with pytest.raises(RuntimeError, match="EDL 503 unavailable"):
            widget.bearerToken = "tok-123"

        assert widget.authStatus == AuthStatus.ERROR
        assert widget.is_authenticated is False

    def test_loads_default_credentials_from_netrc(self, tmp_path, monkeypatch):
        netrc_file = tmp_path / ".netrc"
        netrc_file.write_text(
            "machine urs.earthdata.nasa.gov\nlogin alice\npassword secret\n"
        )
        monkeypatch.setattr(edl_module, "netrc_path", lambda: netrc_file)

        widget = TerraEarthdataLogin()

        assert widget.username == "alice"
        assert widget.password == "secret"


class TestWaitForAuthentication:
    def test_returns_bearer_token_immediately_when_already_authenticated(
        self, make_widget
    ):
        widget, _ = make_widget(authenticated=True)
        widget.bearerToken = "tok-already"

        token = widget.wait_for_authentication()

        assert token == "tok-already"

    def test_polls_ui_events_until_bearer_token_arrives(
        self, make_widget, captured_statuses, monkeypatch
    ):
        widget, _ = make_widget(authenticated=True)
        poll_args: list[int] = []

        @contextmanager
        def fake_ui_events():
            def poll(n=10):
                poll_args.append(n)
                if len(poll_args) == 2:
                    widget.bearerToken = "tok-from-browser"

            yield poll

        monkeypatch.setattr(edl_module, "ui_events", fake_ui_events, raising=False)
        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: True, raising=False)

        token = widget.wait_for_authentication(timeout=1.0, poll_interval=0.01)

        assert token == "tok-from-browser"
        assert widget.is_authenticated is True
        # Two polling ticks (10) followed by the post-auth drain (200) so queued
        # "Run All" cells are all buffered before jupyter-ui-poll replays them.
        assert poll_args == [10, 10, 200]
        assert captured_statuses == [
            "Waiting for Earthdata Login... (sign in above or interrupt the kernel to cancel)",
            "Authenticated with Earthdata Login.",
        ]

    def test_raises_timeout_error_when_timeout_expires(self, make_widget, monkeypatch):
        widget, _ = make_widget(authenticated=True)

        @contextmanager
        def fake_ui_events():
            yield lambda n=10: None

        monkeypatch.setattr(edl_module, "ui_events", fake_ui_events, raising=False)
        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: True, raising=False)

        with pytest.raises(TimeoutError):
            widget.wait_for_authentication(timeout=0.05, poll_interval=0.01)

    def test_raises_runtime_error_outside_jupyter_kernel(
        self, make_widget, monkeypatch
    ):
        widget, _ = make_widget(authenticated=True)
        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: False, raising=False)

        with pytest.raises(RuntimeError, match="Jupyter"):
            widget.wait_for_authentication()

    def test_raises_runtime_error_when_ui_events_unsupported_in_kernel(
        self, make_widget, monkeypatch
    ):
        widget, _ = make_widget(authenticated=True)

        def unsupported_ui_events():
            raise RuntimeError("jupyter-ui-poll does not support this kernel")

        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: True, raising=False)
        monkeypatch.setattr(edl_module, "ui_events", unsupported_ui_events)

        with pytest.raises(RuntimeError, match="not supported in this Jupyter kernel"):
            widget.wait_for_authentication()

    def test_surfaces_underlying_auth_error_during_poll(
        self, make_widget, captured_statuses, monkeypatch
    ):
        widget, _ = make_widget(login_side_effect=RuntimeError("EDL 503 unavailable."))

        @contextmanager
        def fake_ui_events():
            def poll(n=10):
                try:
                    widget.bearerToken = "tok-123"
                except RuntimeError:
                    # Mirrors ipykernel/traitlets catching an exception in a comm callback.
                    pass

            yield poll

        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: True)
        monkeypatch.setattr(edl_module, "ui_events", fake_ui_events)

        with pytest.raises(
            RuntimeError,
            match=r"^Earthdata authentication failed: EDL 503 unavailable\.$",
        ):
            widget.wait_for_authentication(timeout=1.0, poll_interval=0.01)

        assert captured_statuses[-1] == "Earthdata Login failed: EDL 503 unavailable."

    def test_reraises_keyboard_interrupt(
        self, make_widget, captured_statuses, monkeypatch
    ):
        widget, _ = make_widget(authenticated=True)

        @contextmanager
        def fake_ui_events():
            def poll(n=10):
                raise KeyboardInterrupt

            yield poll

        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: True)
        monkeypatch.setattr(edl_module, "ui_events", fake_ui_events)

        with pytest.raises(KeyboardInterrupt):
            widget.wait_for_authentication(timeout=1.0, poll_interval=0.01)

        assert captured_statuses[-1] == "Earthdata Login cancelled."

    def test_ensure_ordered_replay_waits_for_queued_cell_on_main_lock(self):
        execution_order: list[str] = []

        async def scenario():
            lock = asyncio.Lock()

            async def original_replay():
                execution_order.append("replayed_cell_5")

            poll_context = SimpleNamespace(
                _kernel=SimpleNamespace(_main_asyncio_lock=lock),
                replay=original_replay,
            )
            edl_module._ensure_ordered_replay(poll_context)

            async def already_queued_cell_4():
                async with lock:
                    execution_order.append("queued_cell_4")

            # Simulate Cell 3 holding the kernel lock while Cell 4 is already
            # scheduled on the event loop and `replay()` is scheduled via post_run_cell.
            async with lock:
                cell_4_task = asyncio.create_task(already_queued_cell_4())
                replay_task = asyncio.create_task(poll_context.replay())

            await asyncio.gather(cell_4_task, replay_task)

        asyncio.run(scenario())

        assert execution_order == ["queued_cell_4", "replayed_cell_5"]


class TestAutoWaitOnDisplay:
    def test_publishes_widget_before_waiting_in_ipykernel(
        self, make_widget, monkeypatch
    ):
        widget, _ = make_widget(authenticated=True)
        order = []

        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: True)
        monkeypatch.setattr(
            edl_module,
            "publish_display_data",
            lambda data, metadata=None: order.append("publish"),
            raising=False,
        )
        monkeypatch.setattr(
            widget,
            "wait_for_authentication",
            lambda: order.append("wait"),
        )

        widget._ipython_display_()

        assert order == ["publish", "wait"]

    def test_skips_wait_when_wait_is_false(self, make_widget, monkeypatch):
        widget, _ = make_widget(authenticated=True, wait=False)
        events = []

        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: True)
        monkeypatch.setattr(
            edl_module,
            "publish_display_data",
            lambda data, metadata=None: events.append("publish"),
            raising=False,
        )
        monkeypatch.setattr(
            widget,
            "wait_for_authentication",
            lambda: events.append("wait"),
        )

        widget._ipython_display_()

        assert events == ["publish"]

    def test_skips_wait_outside_ipykernel(self, make_widget, monkeypatch):
        widget, _ = make_widget(authenticated=True)
        events = []

        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: False)
        monkeypatch.setattr(
            edl_module,
            "publish_display_data",
            lambda data, metadata=None: events.append("publish"),
            raising=False,
        )
        monkeypatch.setattr(
            widget,
            "wait_for_authentication",
            lambda: events.append("wait"),
        )

        widget._ipython_display_()

        assert events == ["publish"]

    def test_skips_wait_when_already_authenticated(self, make_widget, monkeypatch):
        widget, _ = make_widget(authenticated=True)
        widget.bearerToken = "tok-already"
        events = []

        monkeypatch.setattr(edl_module, "_in_ipykernel", lambda: True)
        monkeypatch.setattr(
            edl_module,
            "publish_display_data",
            lambda data, metadata=None: events.append("publish"),
            raising=False,
        )
        monkeypatch.setattr(
            widget,
            "wait_for_authentication",
            lambda: events.append("wait"),
        )

        widget._ipython_display_()

        assert events == ["publish"]
