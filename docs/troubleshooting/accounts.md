---
title: Sign-in & accounts
description: "tapflow admin init reporting Already initialized, a sign-in that fails or is locked, an invitation or password reset link that has expired or is refused, being signed out after an upgrade, tokens that stopped working, and accounts that differ only in letter case."
---

# Sign-in & accounts

Fixes for creating the first Admin account, signing in, invitation and password reset links, and tokens that stopped working. Inviting teammates and managing members is in [Team, roles & tokens](/operate/team-and-roles).

## `tapflow admin init` says Already initialized {#tapflow-admin-init-fails-already-initialized}

There are two causes, and the command shows the same message for both:

- **An Admin account already exists on the relay.** Sign in, and invite teammates from **Settings → Team**.
- **The command did not run on the relay host.** The relay creates the first account only for a request to `localhost` on the relay host, so a request to the host's LAN address is refused too. Run `tapflow admin init` on the relay host. A relay in Docker has no `tapflow` command: set `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD` and recreate the container, and the relay creates the account as it starts ([Start the relay](/operate/docker#start-the-relay)).

## Sign-in fails {#sign-in-fails}

The sign-in page shows **Invalid email or password** for any failed sign-in. After 5 failed attempts for the same email from the same IP address, the relay refuses sign-ins for a while, and the page shows the same message. Each further failure makes the wait longer, up to 15 minutes. Wait, then sign in with the right password. If the password is lost, an Admin can make a reset link ([below](#password-reset-link-expired)).

## An invitation link has expired {#invitation-link-expired}

The page says **Invitation expired** when the invitation link is more than 7 days old or has already been used. An Admin makes a new invitation in **Settings → Team**. The invite dialog always shows the link to copy, so it can be shared by hand when the relay does not send email (SMTP is not set up).

## A password reset link has expired {#password-reset-link-expired}

The page says **Link expired** when the link is more than 2 hours old, has already been used, or has been replaced by a newer link. An Admin makes a new link with **Reset pwd** on the member's row in **Settings → Team**. The link appears in a dialog to copy and share, and is also emailed when SMTP is set up.

## The invitation says the email is already a member {#invite-already-a-member}

The invite dialog shows **Already a member. Change their role in the list instead.** under the email field, or the invite page says **This email already has an account. Sign in instead, or ask your admin for a password reset link.** An invitation only creates accounts, so an address that already has one cannot be invited again, whatever its letter case.

- To give the member another role, change it in the member list in **Settings → Team**.
- If they forgot their password, an Admin presses **Reset pwd** on their row instead.

## Everyone was signed out after upgrading {#signed-out-after-upgrading}

After upgrading from a version before v0.26.0 to v0.26.0 or later, everyone has to sign in once. From v0.26.0, a signed-in session is tied to the password it was created with, and sessions from earlier versions are not.

For the same reason, when a member's password changes, their browsers are signed out: every browser after a reset, and every browser except the one they used after a change in **Settings → Default** ([Manage members](/operate/team-and-roles#team)).

## Tokens stopped working after a password reset {#tokens-revoked-by-reset}

When a member finishes a password reset, all of their personal access tokens (PATs) are revoked, including API-type tokens in CI and Agent-type tokens on agents. Agents using them disconnect with `Unauthorized: this token was revoked or has expired, or its owner was removed` and keep retrying without success ([It connected, then keeps reconnecting](/troubleshooting/install-and-agents#agent-keeps-reconnecting)). CI requests get `401 Unauthorized`.

After signing in, replace the tokens where the old ones were. For CI, create an API-type token (scope `view, builds:write`) in **Settings → Tokens** and put it in the CI secrets. For agents, an Admin creates an Agent-type token (scope `agent`), and each agent is restarted with it in `--token`. A Viewer cannot open **Settings → Tokens** and creates a token with [`POST /api/v1/tokens`](/reference/api#post-api-v1-tokens) and `"scope": "view,builds:write"` instead. Listing builds and posting comments with a token need `builds:write`. The Viewer role still keeps the token from uploading or changing builds. Changing a password in **Settings → Default** keeps the tokens.

## Two accounts differ only in letter case {#accounts-differ-in-case}

When the relay starts, its log shows a warning such as `Accounts 2,3 differ only in letter case or spaces`, followed by the address. tapflow compares email addresses without regard to letter case or surrounding spaces, but two accounts that an earlier version created as, for example, `alice@example.com` and `Alice@example.com` were left as they were. Each still signs in only with its exact address. Remove the one nobody uses in **Settings → Team**, and the warning is gone from the next start.
