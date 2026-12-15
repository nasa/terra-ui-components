from __future__ import annotations

import asyncio  # SHIM(jupyter-ui-poll==1.2.0): only used by _ensure_ordered_replay
import importlib.metadata
import os
import time
from enum import Enum
from typing import Any

import traitlets
from IPython.core.getipython import get_ipython
from IPython.display import Markdown, display, publish_display_data
from jupyter_ui_poll import ui_events

from ..base import TerraBaseWidget

# Optional imports - check availability before using
try:
    import earthaccess
    from earthaccess.auth import netrc_path
    from earthaccess.exceptions import LoginStrategyUnavailable
except ImportError:
    earthaccess = None
    netrc_path = None
    LoginStrategyUnavailable = Exception

try:
    from tinynetrc import Netrc
except ImportError:
    Netrc = None

try:
    __version__ = importlib.metadata.version("terra_earthdata_login")
except importlib.metadata.PackageNotFoundError:
    __version__ = "unknown"


def _in_ipykernel() -> bool:
    """
    Return True when running inside an IPython kernel (False in marimo or plain Python).

    Note: Some hosted kernels (e.g., Google Colab) expose a `.kernel` attribute
    without supporting `jupyter_ui_poll`; `wait_for_authentication` handles that
    when entering `ui_events()`.
    """
    shell = get_ipython()

    return shell is not None and hasattr(shell, "kernel")


# --- SHIM(jupyter-ui-poll==1.2.0): delete this block once fixed upstream ---
def _ensure_ordered_replay(poll_context: Any) -> None:
    """Work around an `ipykernel 7+` + `jupyter-ui-poll==1.2.0` cell-reordering race.

    External context:
    On `ipykernel 7+`, `ShellChannelThread` forwards messages to the main thread
    over an `inproc` ZMQ socket watched by `ZMQStream`. Before `ui_events()`
    starts polling, `ZMQStream` can already have popped the next queued "Run All"
    cell into an asyncio `shell_main` task waiting on `kernel._main_asyncio_lock`,
    while `ui_poll()` pulls subsequent cells off the socket into
    `poll_context._events`. When the current cell finishes, `jupyter-ui-poll 1.2.0`
    schedules `replay()` via `asyncio.ensure_future()` without yielding a turn to
    already-scheduled `shell_main` tasks and without acquiring `_main_asyncio_lock`,
    allowing later cells to jump ahead of the already-queued cell.

    Because Python's `asyncio.Lock` is non-reentrant, this workaround is coupled
    to `jupyter-ui-poll==1.2.0` (pinned in `pyproject.toml`): if an upstream
    release acquires `_main_asyncio_lock` inside `replay()`, remove this wrapper
    when bumping the pin.
    """
    original_replay = getattr(poll_context, "replay", None)
    if original_replay is None or getattr(
        original_replay, "_terra_ordered_replay", False
    ):
        return

    async def _ordered_replay() -> None:
        lock = getattr(
            getattr(poll_context, "_kernel", None), "_main_asyncio_lock", None
        )
        if lock is not None:
            # Yield one event-loop turn only on `ipykernel 7+` so any `shell_main`
            # task already queued by `ZMQStream` enters `_main_asyncio_lock` ahead
            # of the deferred cells in `poll_context._events`.
            await asyncio.sleep(0)
            async with lock:
                await original_replay()
        else:
            await original_replay()

    # Tag the wrapper itself (not `poll_context`) so patching is a single atomic
    # write and `__slots__ = ("replay",)` wrappers cannot end up half-patched.
    _ordered_replay._terra_ordered_replay = True  # type: ignore[attr-defined]

    # Guard the attribute write so read-only wrappers or test doubles cannot
    # crash `wait_for_authentication()`.
    try:
        poll_context.replay = _ordered_replay
    except (AttributeError, TypeError):
        return


def _drain_pending_shell_messages(
    poll_context: Any,
    ui_poll: Any,
    *,
    max_duration: float = 1.0,
) -> None:
    """Drain queued shell messages into `jupyter-ui-poll`'s replay buffer.

    External context:
    On `ipykernel 7+`, `jupyter-ui-poll 1.2.0` restores the real `execute_request`
    handler inside `post_run_cell` and schedules `replay()` asynchronously. Any
    queued "Run All" `execute_request` still unread on `SubshellManager`'s
    `_shell_channel_to_main.to_socket` when `wait_for_authentication()` returns
    can be dispatched by `ZMQStream` ahead of `replay()`.

    Polling `socket.poll(0, zmq.POLLIN)` drains the exact buffered queue with no
    arbitrary cell-count cap and zero wasted polls when empty. Cross-thread access
    is safe because `ui_poll(1)` blocks synchronously on `Future.result()`, so
    `jupyter-ui-poll`'s `AsyncThread` is idle whenever the main thread checks
    `socket.poll(0)`. `max_duration` prevents an infinite loop under continuous
    `comm_msg` traffic.

    On `ipykernel < 7` (no `shell_channel_thread`), `kernel.do_one_iteration()`
    already flushes `shell_stream` in a single call, so `ui_poll(1)` suffices.

    Coupled to `jupyter-ui-poll==1.2.0` (pinned in `pyproject.toml`); delete
    alongside `_ensure_ordered_replay` once upstream fixes `ipykernel 7+` replay
    ordering.
    """
    kernel = getattr(poll_context, "_kernel", None)
    manager = getattr(getattr(kernel, "shell_channel_thread", None), "manager", None)
    socket = getattr(
        getattr(manager, "_shell_channel_to_main", None), "to_socket", None
    )
    if socket is None:
        ui_poll(1)
        return

    import zmq

    deadline = time.monotonic() + max_duration
    try:
        while socket.poll(0, zmq.POLLIN) and time.monotonic() < deadline:
            ui_poll(1)
    except zmq.ZMQError:
        # Socket closed (e.g., kernel shutting down); nothing left to drain.
        return


# --- END SHIM(jupyter-ui-poll==1.2.0) ---


class AuthStatus(str, Enum):
    AUTHENTICATED = "authenticated"
    ERROR = "error"
    PENDING = "pending"
    UNAUTHENTICATED = "unauthenticated"


tinynetrc_package_error = (
    "tinynetrc is not installed. Please install it using: pip install tinynetrc"
)

earthaccess_package_error = (
    "earthaccess is not installed. Please install it using: pip install earthaccess"
)


class TerraEarthdataLogin(TerraBaseWidget):
    __auth_error: str | None = None
    _esm = (
        TerraBaseWidget.get_autoloader()
        + """
    function render({ model, el }) {
        // Remove JupyterLab's output-scrolling cap so the full login form stays visible.
        // Run both immediately and on the next frame in case `el` attaches after `render()`.
        const unscrollCell = () => {
            el.closest('.jp-mod-outputsScrolled')?.classList.remove(
                'jp-mod-outputsScrolled'
            )
        }
        unscrollCell()
        requestAnimationFrame(unscrollCell)

        // create an instance of the component
        const component = document.createElement('terra-earthdata-login')

        /**
        * Set initial property values
        * NOTE: In reality, we won't need to have the ability to set EVERY property in a Jupyter Notebook, feel free to remove the ones that don't make sense
        *
        * model.get() pulls from the Jupyter notebooks state. We'll use the state to set the initial value for each property
        */
        component.loggedInMessage = model.get('loggedInMessage')
        component.loggedOutMessage = model.get('loggedOutMessage')
        component.loadingMessage = model.get('loadingMessage')
        component.username = model.get('username')
        component.password = model.get('password')
        component.autoLogin = model.get('autoLogin')

        const initialToken = model.get('bearerToken')

        // Set via attribute (not JS property) so attributeChangedCallback populates
        // `this.bearerToken` before `connectedCallback()` during custom-element upgrade.
        if (initialToken) {
            component.setAttribute('bearer-token', initialToken)
        }

        const syncBearerToken = nextToken => {
            if (model.get('bearerToken') !== nextToken) {
                model.set('bearerToken', nextToken)
                model.save_changes()
            }
        }

        // Attach before appendChild so synchronous terra-login emissions during
        // connectedCallback() (e.g., cached localStorage tokens) are never missed.
        component.addEventListener('terra-login', event => {
            const { token, user, isLoading, error } = event.detail ?? {}

            // Sync immediately once both `user` and `token` are confirmed—even if
            // `isLoading` is stuck `true` (e.g., AuthService.getUserInfo() returning
            // early on an already-authenticated user in another notebook tab).
            if (user && token) {
                syncBearerToken(token)
                return
            }

            // Ignore intermediate loading states and the transient pre-validation
            // emission when `authService.subscribe()` seeds a bearerToken before
            // `/user` finishes checking it.
            if (isLoading || (token && !error)) {
                return
            }

            syncBearerToken('')
        })

        /**
        * add the component to the cell
        * it should now be visible in the notebook!
        */
        el.appendChild(component)

        // Trigger autoloader discovery inside `el` for Shadow DOM hosts (e.g., marimo)
        // where the document-level MutationObserver cannot see appended children.
        // No-op in Jupyter once `<terra-earthdata-login>` is already registered.
        terraDiscover(el)

        // Belt-and-suspenders fallback in case auth settled before the custom
        // element upgraded. Supports both AuthMixin shapes (`component.user`
        // and legacy `component.authState?.user`).
        customElements.whenDefined('terra-earthdata-login').then(() => {
            const user = component.user ?? component.authState?.user
            if (user && component.bearerToken) {
                syncBearerToken(component.bearerToken)
            }
        })

        /**
        * Set up property change handlers
        * This way if someone in the Jupyter Notebook changes the property externally, we reflect the change
        * back to the component.
        *
        * If this isn't here, the component can't be changed after it's initial render
        */
        model.on('change:loggedInMessage', () => {
            component.loggedInMessage = model.get('loggedInMessage')
        })
        model.on('change:loggedOutMessage', () => {
            component.loggedOutMessage = model.get('loggedOutMessage')
        })
        model.on('change:loadingMessage', () => {
            component.loadingMessage = model.get('loadingMessage')
        })
        model.on('change:username', () => {
            component.username = model.get('username')
        })
        model.on('change:password', () => {
            component.password = model.get('password')
        })
        model.on('change:autoLogin', () => {
            component.autoLogin = model.get('autoLogin')
        })
        model.on('change:credentialsError', () => {
            console.error('credentialsError: ', model.get('credentialsError'))
        })
    }

    export default { render }
    """
    )

    # Component properties
    # While we have properties in the component, we also need to tell Python about them as well.
    # Again, you don't technically need all these. If Jupyter Notebooks don't need access to them, you can remove them from here
    loggedInMessage = traitlets.Unicode("").tag(sync=True)
    loggedOutMessage = traitlets.Unicode("").tag(sync=True)
    loadingMessage = traitlets.Unicode("").tag(sync=True)
    bearerToken = traitlets.Unicode("").tag(sync=True)
    username = traitlets.Unicode().tag(sync=True)
    password = traitlets.Unicode().tag(sync=True)
    credentialsError = traitlets.Unicode("").tag(sync=True)
    autoLogin = traitlets.Bool(True).tag(sync=True)
    authStatus = traitlets.Enum(
        values=list(AuthStatus),
        default_value=AuthStatus.UNAUTHENTICATED,
    ).tag(sync=True)

    wait = traitlets.Bool(True)

    def _check_dependencies(self):
        """
        Check if required dependencies are available and raise an error if not.
        """
        missing_deps = []
        if earthaccess is None:
            missing_deps.append("earthaccess")
        if Netrc is None:
            missing_deps.append("tinynetrc")

        if missing_deps:
            deps_str = " and ".join(missing_deps)
            raise ImportError(
                f"The following required dependencies are not installed: {deps_str}. "
                f"Please install them using: pip install {' '.join(missing_deps)}"
            )

    @traitlets.default("username")
    def _default_username(self):
        """
        Get the default username from the .netrc file or environment variable
        """
        username, _password = self._get_default_credentials()
        if username is not None:
            return username
        return ""

    @traitlets.default("password")
    def _default_password(self):
        """
        Get the default password from the .netrc file or environment variable
        """
        _username, password = self._get_default_credentials()
        if password is not None:
            return password
        return ""

    @property
    def is_authenticated(self) -> bool:
        return self.authStatus == AuthStatus.AUTHENTICATED and len(self.bearerToken) > 0

    def _authenticate(self, token):
        """
        Authenticate Python's `earthaccess` session using the EDL bearer token
        received from the browser widget.
        """
        self.authStatus = AuthStatus.PENDING
        self.__auth_error = None

        if earthaccess is None:
            self.authStatus = AuthStatus.ERROR
            self.__auth_error = earthaccess_package_error

            raise ImportError(self.__auth_error)
        try:
            os.environ["EARTHDATA_TOKEN"] = token
            auth = earthaccess.login(strategy="environment")

            if auth.authenticated:
                self.authStatus = AuthStatus.AUTHENTICATED
            else:
                self.authStatus = AuthStatus.ERROR
                self.__auth_error = "Earthaccess could not log you in."

        except Exception as err:
            self.authStatus = AuthStatus.ERROR
            self.__auth_error = str(err)

            raise

    @traitlets.observe("bearerToken")
    def _observe_bearer_token(self, change):
        """
        Whenever the bearer token changes, we want to login to earthaccess with the new token
        """
        if not change["new"]:
            self.authStatus = AuthStatus.UNAUTHENTICATED
            self.__auth_error = None
            os.environ.pop("EARTHDATA_TOKEN", None)

            return

        self._authenticate(change["new"])

    def _ipython_display_(self) -> None:
        """
        Render the widget in Jupyter and pause until authenticated when `wait=True`.

        Why this lives in `_ipython_display_` instead of `_repr_mimebundle_` or `__init__`:
        Jupyter must receive the widget's `display_data` payload *before* Python blocks,
        otherwise the browser never mounts the login UI and waiting deadlocks. Keeping
        `_repr_mimebundle_` intact also preserves composability in containers (`VBox`)
        and non-IPython reactive runtimes (such as `marimo`).
        """
        bundle = self._repr_mimebundle_()
        if bundle is None:
            return

        # IPython's `_repr_mimebundle_` spec allows returning either a
        # `(data, metadata)` tuple (`anywidget.AnyWidget`) or a plain `dict`
        # (base `ipywidgets.Widget`); support both shapes defensively.
        if isinstance(bundle, tuple):
            data, metadata = bundle
        else:
            data, metadata = bundle, None

        publish_display_data(data=data, metadata=metadata)

        if self.wait and not self.is_authenticated and _in_ipykernel():
            self.wait_for_authentication()

    def wait_for_authentication(
        self,
        timeout: float | None = None,
        poll_interval: float = 0.1,
    ) -> str:
        """
        Block execution until Earthdata Login and `earthaccess` authentication finish.

        Prevents the Jupyter "Run All Cells" race condition by pumping incoming widget
        `comm_msg` updates via `jupyter-ui-poll` while holding queued downstream cells
        in order (this happens over named ZMQ channels--not too unlike NATS). Plain
        `time.sleep()` or `asyncio.sleep()` would stall shell-channel `comm_msg`
        processing and deadlock login.

        Args:
            timeout: Maximum seconds to wait, or `None` to wait indefinitely (matching
                interactive `earthaccess.login()`; interrupt the kernel to cancel).
            poll_interval: Seconds to sleep between UI event polls.

        Returns:
            The authenticated EDL bearer token string.

        Raises:
            RuntimeError: If authentication fails or interactive waiting is unsupported
                in the current runtime/kernel.
            TimeoutError: If `timeout` elapses before authentication completes.
            KeyboardInterrupt: If the user interrupts the cell while waiting.
        """
        if self.is_authenticated:
            return self.bearerToken

        if not _in_ipykernel():
            raise RuntimeError(
                "Not authenticated. Interactive waiting is only supported inside a "
                "Jupyter kernel; please log in using the widget and re-run this cell."
            )

        # Acquire `ui_events()` in its own try/except before displaying status or
        # entering the loop: `jupyter-ui-poll` raises `RuntimeError` on unsupported
        # kernels, which must not be confused with an auth-failure `RuntimeError`
        # inside the loop (and shouldn't flash a stray "Waiting..." banner first).
        try:
            poll_context = ui_events()
        except (AttributeError, KeyError, NotImplementedError, RuntimeError) as err:
            raise RuntimeError(
                "Not authenticated. Interactive waiting is not supported in this "
                "Jupyter kernel; please log in using the widget and re-run this cell."
            ) from err

        # SHIM(jupyter-ui-poll==1.2.0): delete call when removing `_ensure_ordered_replay`.
        _ensure_ordered_replay(poll_context)

        status = display(
            Markdown(
                "Waiting for Earthdata Login... (sign in above or interrupt the kernel to cancel)"
            ),
            display_id=True,
        )

        def _update_status(message: str) -> None:
            if status is not None:
                status.update(Markdown(message))

        deadline = time.monotonic() + timeout if timeout is not None else None

        try:
            with poll_context as ui_poll:
                while not self.is_authenticated:
                    if self.authStatus == AuthStatus.ERROR:
                        detail = (
                            f": {self.__auth_error.rstrip('.')}"
                            if self.__auth_error
                            else ""
                        )
                        _update_status(f"Earthdata Login failed{detail}.")

                        raise RuntimeError(f"Earthdata authentication failed{detail}.")
                    if deadline is not None and time.monotonic() >= deadline:
                        _update_status("Timed out waiting for Earthdata Login.")

                        raise TimeoutError("Timed out waiting for Earthdata Login.")

                    ui_poll(10)
                    if (
                        not self.is_authenticated
                        and self.authStatus != AuthStatus.ERROR
                    ):
                        time.sleep(poll_interval)

                # SHIM(jupyter-ui-poll==1.2.0): delete call when removing `_drain_pending_shell_messages`.
                _drain_pending_shell_messages(poll_context, ui_poll)
        except KeyboardInterrupt:
            _update_status("Earthdata Login cancelled.")
            raise

        _update_status("Authenticated with Earthdata Login.")

        return self.bearerToken

    def _get_default_credentials(self):
        """
        Get the default credentials from the .netrc file
        """
        try:
            return self._get_default_credentials_from_netrc()
        except (ImportError, LoginStrategyUnavailable) as e:
            self.credentialsError = str(e)
            return self._get_default_credentials_from_environment()

    def _get_default_credentials_from_netrc(self):
        """
        Get the default credentials from the .netrc file
        """
        if earthaccess is None or netrc_path is None:
            raise ImportError(earthaccess_package_error)
        if Netrc is None:
            raise ImportError(tinynetrc_package_error)

        netrc_loc = netrc_path()

        try:
            my_netrc = Netrc(str(netrc_loc))
        except FileNotFoundError as err:
            raise LoginStrategyUnavailable(f"No .netrc found at {netrc_loc}") from err
        except Exception as err:
            raise LoginStrategyUnavailable(
                f"Problem parsing the .netrc file {netrc_loc}: {err}"
            ) from err

        creds = my_netrc["urs.earthdata.nasa.gov"]
        if creds is None:
            raise LoginStrategyUnavailable(
                f"Earthdata Login hostname urs.earthdata.nasa.gov not found in .netrc file {netrc_loc}"
            )

        username = creds["login"]
        password = creds["password"]

        if username is None:
            raise LoginStrategyUnavailable(
                f"Username not found in .netrc file {netrc_loc}"
            )
        if password is None:
            raise LoginStrategyUnavailable(
                f"Password not found in .netrc file {netrc_loc}"
            )

        return username, password

    def _get_default_credentials_from_environment(self):
        """
        Get the default credentials from the environment variable
        """
        return os.environ.get("EARTHDATA_USERNAME", ""), os.environ.get(
            "EARTHDATA_PASSWORD", ""
        )
