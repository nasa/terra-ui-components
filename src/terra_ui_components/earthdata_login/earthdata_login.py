import asyncio
import importlib.metadata
import os
from enum import Enum

import traitlets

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
    _esm = (
        TerraBaseWidget.get_autoloader()
        + """
    function render({ model, el }) {
        const cell = el.closest('.lm-Widget');
        if (cell && cell.classList.contains('jp-mod-outputsScrolled')) {
            cell.classList.remove('jp-mod-outputsScrolled');
        }

        // create an instance of the component
        let component = document.createElement('terra-earthdata-login')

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

        const syncBearerToken = (nextToken) => {
            if (model.get('bearerToken') !== nextToken) {
                model.set('bearerToken', nextToken)
                model.save_changes()
            }
        }

        // Attach before appendChild so synchronous terra-login emissions during
        // connectedCallback() (e.g., cached localStorage tokens) are never missed.
        component.addEventListener('terra-login', (e) => {
            const { token, user, isLoading } = e.detail ?? {}

            // Ignore intermediate loading states so an unverified cached token
            // is never synced to Python before /user confirms it.
            if (isLoading) return

            syncBearerToken(user && token ? token : '')
        })

        /**
         * add the component to the cell
         * it should now be visible in the notebook!
         */
        el.appendChild(component)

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

    export default { render };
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
        username, password = self._get_default_credentials()
        if username is not None:
            return username
        return ""

    @traitlets.default("password")
    def _default_password(self):
        """
        Get the default password from the .netrc file or environment variable
        """
        username, password = self._get_default_credentials()
        if password is not None:
            return password
        return ""

    @property
    def is_authenticated(self) -> bool:
        return self.authStatus == AuthStatus.AUTHENTICATED and len(self.bearerToken) > 0

    def _authenticate(self, token):
        self.authStatus = AuthStatus.PENDING

        if earthaccess is None:
            self.authStatus = AuthStatus.ERROR
            raise ImportError(earthaccess_package_error)
        try:
            os.environ["EARTHDATA_TOKEN"] = token
            auth = earthaccess.login(strategy="environment")

            if auth.authenticated:
                self.authStatus = AuthStatus.AUTHENTICATED
            else:
                self.authStatus = AuthStatus.ERROR

        except Exception:
            self.authStatus = AuthStatus.ERROR
            raise

    @traitlets.observe("bearerToken")
    def _observe_bearer_token(self, change):
        """
        Whenever the bearer token changes, we want to login to earthaccess with the new token
        """
        if not change["new"]:
            self.authStatus = AuthStatus.UNAUTHENTICATED
            os.environ.pop("EARTHDATA_TOKEN", None)

            return

        self._authenticate(change["new"])

    async def wait_for_authentication(self):
        # # If authentication has already completed, return immediately.
        # if self.authStatus == "authenticated":
        #     print("Authentication completed successfully.")
        #     return True

        # # If we have a token but authentication hasn't been performed yet,
        # # authenticate it now. This handles the cached-token case.
        # if self.bearerToken and self.authStatus == "":
        #     self._authenticate(self.bearerToken)
        print(
            "WAIT START:",
            "bearerToken =",
            repr(self.bearerToken),
            "authStatus =",
            repr(self.authStatus),
        )

        # Wait for the browser authentication state to reach a terminal state.
        while self.authStatus in ("", "pending"):
            await asyncio.sleep(0.5)
            print(
                "WAIT:",
                "bearerToken =",
                repr(self.bearerToken),
                "authStatus =",
                repr(self.authStatus),
            )

        if self.authStatus == "authenticated":
            return True

        if self.authStatus == "error":
            raise RuntimeError("Earthdata authentication failed")

        raise RuntimeError(f"Unexpected authentication status: {self.authStatus}")

    def _get_default_credentials(self):
        """
        Get the default credentials from the .netrc file
        """
        try:
            return self._get_default_credentials_from_netrc()
        except Exception as e:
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
