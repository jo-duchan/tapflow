---
"@tapflowio/relay": minor
---

The team can sign in with an OpenID Connect provider (Google Workspace, Microsoft Entra ID, Okta, Keycloak, and similar) instead of a tapflow password. An Admin sets `TAPFLOW_OIDC_ISSUER`, `TAPFLOW_OIDC_CLIENT_ID`, `TAPFLOW_OIDC_CLIENT_SECRET` and `TAPFLOW_OIDC_REDIRECT_URI`, and the login page gains a "Continue with" button. A verified email that matches an existing account signs in to that account with its role and password unchanged; a new person gets an account with the role in `TAPFLOW_OIDC_DEFAULT_ROLE` (`Viewer` by default). Password sign-in is unchanged. Setup is in the configuration reference, under "OIDC single sign-on".
