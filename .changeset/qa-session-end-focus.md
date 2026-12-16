---
'@tapflowio/relay': patch
---

Dashboard: when a QA session ends, keyboard focus that was in the device viewer moves to the first Mac in the list, or to the app's name in the breadcrumb when no Mac is listed, instead of the top of the page (#1234). This holds when the agent went away some seconds before the session ended. Picking a Mac, and going back through the breadcrumb, move focus to the list that replaces it the same way.
