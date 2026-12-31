from __future__ import annotations

import asyncio  # SHIM(jupyter-ui-poll==1.2.0): only used by _ensure_ordered_replay tests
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
        # SHIM(jupyter-ui-poll==1.2.0): third element (`1`) comes from
        # `_drain_pending_shell_messages`'s non-ipykernel-7 fallback; change to
        # `[10, 10]` if that shim is removed.
        assert poll_args == [10, 10, 1]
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

    # SHIM(jupyter-ui-poll==1.2.0): delete the 3 `_ensure_ordered_replay` tests below with the shim.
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

    def test_ensure_ordered_replay_ignores_readonly_poll_context(self):
        class _ReadOnlyContext:
            @property
            def replay(self):
                async def _noop():
                    pass

                return _noop

        # Must not raise when `replay` itself cannot be reassigned.
        edl_module._ensure_ordered_replay(_ReadOnlyContext())

    def test_ensure_ordered_replay_is_idempotent_on_slotted_poll_context(self):
        class _SlottedContext:
            __slots__ = ("replay",)

            def __init__(self):
                async def _noop():
                    pass

                self.replay = _noop

        poll_context = _SlottedContext()

        edl_module._ensure_ordered_replay(poll_context)
        first_wrapped = poll_context.replay
        edl_module._ensure_ordered_replay(poll_context)

        assert poll_context.replay is first_wrapped

    def test_ensure_ordered_replay_runs_directly_without_main_lock(self):
        called = False

        async def original_replay():
            nonlocal called
            called = True

        poll_context = SimpleNamespace(_kernel=SimpleNamespace(), replay=original_replay)
        edl_module._ensure_ordered_replay(poll_context)

        asyncio.run(poll_context.replay())

        assert called is True


# SHIM(jupyter-ui-poll==1.2.0): delete this test class when removing `_drain_pending_shell_messages`.
class TestDrainPendingShellMessages:
    @staticmethod
    def _make_ipykernel7_context(socket):
        return SimpleNamespace(
            _kernel=SimpleNamespace(
                shell_channel_thread=SimpleNamespace(
                    manager=SimpleNamespace(
                        _shell_channel_to_main=SimpleNamespace(to_socket=socket)
                    )
                )
            )
        )

    def test_drains_exact_number_of_queued_messages_past_200(self):
        remaining = 250
        poll_args: list[int] = []

        class _FakeSocket:
            def poll(self, timeout, flags):
                assert timeout == 0
                return flags if remaining > 0 else 0

        def fake_ui_poll(n):
            nonlocal remaining
            poll_args.append(n)
            remaining -= 1

        ctx = self._make_ipykernel7_context(_FakeSocket())
        edl_module._drain_pending_shell_messages(ctx, fake_ui_poll)

        assert remaining == 0
        assert poll_args == [1] * 250

    def test_does_zero_polls_when_ipykernel7_socket_is_empty(self):
        poll_calls = 0

        class _EmptySocket:
            def poll(self, timeout, flags):
                return 0

        def fake_ui_poll(n):
            nonlocal poll_calls
            poll_calls += 1

        ctx = self._make_ipykernel7_context(_EmptySocket())
        edl_module._drain_pending_shell_messages(ctx, fake_ui_poll)

        assert poll_calls == 0

    def test_respects_max_duration_cap_under_continuous_messages(self, monkeypatch):
        ticks = iter([0.0, 0.2, 0.6, 1.1])
        monkeypatch.setattr(edl_module.time, "monotonic", lambda: next(ticks))
        poll_calls = 0

        class _AlwaysReadySocket:
            def poll(self, timeout, flags):
                return flags

        def fake_ui_poll(n):
            nonlocal poll_calls
            poll_calls += 1

        ctx = self._make_ipykernel7_context(_AlwaysReadySocket())
        edl_module._drain_pending_shell_messages(ctx, fake_ui_poll, max_duration=1.0)

        assert poll_calls == 2

    def test_falls_back_to_single_poll_without_ipykernel7_socket(self):
        poll_args: list[int] = []

        edl_module._drain_pending_shell_messages(
            SimpleNamespace(_kernel=SimpleNamespace()),
            lambda n: poll_args.append(n),
        )

        assert poll_args == [1]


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

    def test_handles_plain_dict_repr_mimebundle(self, make_widget, monkeypatch):
        widget, _ = make_widget(authenticated=True, wait=False)
        published: list[tuple[dict, object]] = []

        monkeypatch.setattr(
            widget,
            "_repr_mimebundle_",
            lambda: {"text/plain": "TerraEarthdataLogin()"},
        )
        monkeypatch.setattr(
            edl_module,
            "publish_display_data",
            lambda data, metadata=None: published.append((data, metadata)),
        )

        widget._ipython_display_()

        assert published == [({"text/plain": "TerraEarthdataLogin()"}, None)]
