---
meta:
    title: Earthdata Login
    description:
layout: component
---

```html:preview
<terra-earthdata-login></terra-earthdata-login>
```

```jupyter
%pip install -q "terra_ui_components" "anywidget"
from terra_ui_components import TerraEarthdataLogin
auth = TerraEarthdataLogin()
auth
```

## Jupyter Notebook Behavior

When displayed in a Jupyter kernel (`display(auth)` or as the final expression in a cell), `TerraEarthdataLogin` pauses cell execution until authentication finishes. This prevents **Run All** race conditions whether you authenticate via a cached browser token, `.netrc` or environment credentials, or interactive sign-in. Downstream cells run automatically once `auth.bearerToken` and `earthaccess` are ready. Interrupting the kernel cancels the wait cleanly without resetting the kernel.

### Non-blocking mode and explicit waiting

Pass `wait=False` to display the widget without pausing execution (for example, inside an `ipywidgets` layout container), and call `wait_for_authentication()` explicitly when you want to wait or specify a timeout:

```python
from terra_ui_components import TerraEarthdataLogin

auth = TerraEarthdataLogin(wait=False)
display(auth)

# Pause later with an optional timeout (in seconds); returns the bearer token
token = auth.wait_for_authentication(timeout=300)
```

In non-`ipykernel` environments (such as `marimo`), the widget never blocks automatically so reactive notebook execution stays unaffected.

[component-metadata:terra-earthdata-login]
