---
title: Team, roles & tokens
description: "Invite teammates and give each a role, manage members (change role, remove, reset a password), and create personal access tokens for CI, scripts and agents on other hosts, from the dashboard's Settings."
---

# Team, roles & tokens {#team-roles-tokens}

An Admin invites teammates and gives each a role in **Settings → Team**. The role decides what a teammate can change. In **Settings → Tokens**, Admins, Developers and QA create personal access tokens (PATs) for CI and scripts, and Admins also create the tokens that tapflow agents on other hosts connect with. Both pages are under **Settings** in the sidebar, which shows each member only the pages their role can open.

## Roles {#roles}

Every account has one of four roles, and only an Admin can change it.

| Role | What it can do |
|---|---|
| **Viewer** | Find and test builds in a [QA Session](/testing/qa-session), and comment. Cannot upload builds, change review status, manage apps, record flow runs, or list or register webhooks. |
| **QA**, **Developer** | Everything a Viewer can, plus upload builds, change a build's review status, schedule build deletion, add, edit and delete apps, record flow runs, manage [webhooks](/operate/webhooks) and create API-type tokens (scope `view, builds:write`). The two roles have the same permissions. |
| **Admin** | Everything QA and Developer can, plus the Admin-only tasks: inviting members, changing roles, removing other members, resetting passwords, workspace settings, Agent-type tokens (scope `agent`) and [renaming and hiding devices](/testing/qa-session#organize-devices). |

## Invite teammates {#invite-teammates}

<a id="_3-invite-your-team"></a>

1. In **Settings → Team**, click **Invite member**.
2. Enter the teammate's email and pick a role. **QA** is selected by default.
3. Click **Generate invite link**. The link appears in the dialog, and is copied to your clipboard when the browser allows it. Send it to the teammate.

An email already in use by a member is refused, with a message under the email field. An invite link works once and expires after 7 days. The address the link in the dialog starts with depends on how the relay is reached ([Deployment options](/operate/deployment#internal-access-same-network)). A relay in Docker cannot tell its LAN address, so without a tunnel or `relay.url` that link starts with the address in your browser's address bar.

When tapflow can send email (SMTP is set up in [Configuration](/reference/configuration)), the teammate also gets the link by email. The emailed link starts with the tunnel's public address or `relay.url`, and without either it starts with `localhost`, which works only on the relay host. If you send invites by email, set up a tunnel or `relay.url`.

## Pending invitations {#pending-invitations}

The **Pending invitations** list in **Settings → Team**, below **Members**, shows every invitation that has not been used, revoked or expired, soonest to expire first. Each row shows the invited email, the role the invitation grants, who sent it and the expiry date. An invitation made without an email shows **No email address**, and one made before tapflow recorded the sender shows **Not recorded** under **Invited by**. When there are none, the list shows **No pending invitations.**

To revoke an invitation, click **Revoke** in its row, then **Revoke** in the confirmation dialog. The link stops working at once. Any Admin can revoke any pending invitation, including one another Admin sent.

When an Admin's role changes to Developer, QA or Viewer, every pending invitation recorded as sent by them is revoked at the same time, and removing a member revokes theirs in the same way. Invitations sent by other Admins stay pending. Keeping the Admin role leaves pending invitations in place, and changing a member back to Admin does not restore invitations that were revoked. Send a fresh invitation if the teammate still needs to join.

Invitations that show **Not recorded** are the exception. Because tapflow does not know who sent them, a role change or removal does not revoke them. They stay pending until they expire or an Admin revokes them from the list.

## Manage members {#team}

The **Members** list in **Settings → Team** shows each member's nickname, email, role and join date. Only an Admin sees this page.

- **Change a role**: pick another role in the member's row. The new role applies at once, without the member signing in again. If an Admin moves to another role, the pending invitations recorded as sent by them are revoked too ([Pending invitations](#pending-invitations)).
- **Remove**: deletes the account and revokes the pending invitations recorded as sent by the member ([Pending invitations](#pending-invitations)). The member is signed out everywhere, every token they own is revoked, and their open device sessions and the agents connected with their tokens are disconnected. What they made stays: their builds and recordings are kept without an uploader name, and their comments are shown as written by **Removed member**. You cannot remove yourself.
- **Reset pwd**: creates a password reset link and shows it in a dialog to copy and send. When SMTP is set up, the member also gets it by email. The link works once, for 2 hours, and creating a new one turns off the earlier one. When the member uses it, their tokens are revoked, CI and agents included, as described below.

Nothing changes for the member until they use the reset link. When they set a new password with it, they are signed out everywhere and every PAT they own is revoked, including those in CI and on agents. The same happens when an Admin resets their own password with a link. Changing a password in **Settings → Default** keeps the tokens.

To reconnect CI and agents after a reset, create new tokens, put them in the CI secrets, and restart each agent with its new token. The Agent-type tokens have to come from an Admin.

## Tokens {#tokens}

**Settings → Tokens** lists your own tokens. Admins, Developers and QA see the page. Admins cannot see or revoke another member's tokens. To revoke all of them, see [Manage members](#team).

| Type | Scope | Use | Who can create it |
|---|---|---|---|
| **API** | `view, builds:write` | Uploading builds and adding comments from CI ([Upload from CI](/operate/ci-distribution)), `tapflow flow run`, and the [MCP server](/ai-agents/mcp-server). It can also control devices, as a signed-in teammate can. | Admin, Developer, QA |
| **Agent** | `agent` | A tapflow agent on a host other than the relay host ([Agents](/operate/agents#remote-relay-authentication)) | Admin |

A Viewer does not see the page, but can still create an API-type token through the [REST API](/reference/api#post-api-v1-tokens).

A token acts with its owner's current role, within its own scope. An Agent-type token stops working when its owner is no longer an Admin, and disconnects the agents that use it. An API-type token whose owner becomes a Viewer can no longer upload builds, record flow runs or manage webhooks.

To create one, click **New token** and enter a **Name**, an **Expiration** and a **Type**. Pick 7, 30, 60 or 90 days, **Custom…** (1 to 365 days) or **No expiration**. The default is 30 days. If you pick **No expiration**, the dialog recommends 90 days or less for CI, and the list marks the token **No expiration**.

The token is shown once, so copy it before you close the dialog. For an Agent-type token, the dialog also shows a `tapflow agent start` command for this relay.

**Revoke** invalidates a token at once and closes the connections opened with it. An expired token stays in the list, marked **Expired**.

## Other settings {#default}

**Settings → Default** also holds settings for the whole team:

- **Workspace**: the team name and logo. Admin only.
- **Flow run videos**: how long passed flows' videos are kept and how much storage they may use. Admin only ([Flow Runs](/automation/runs#recording)).
- **Apps**: rename or delete apps, or [merge and split them](/testing/app-center#merge-apps). Admin, Developer and QA, once there is an app.

Each member's own profile, Flow Capture and password settings are on the same page ([For teammates](/get-started/teammates#profile)).

## Related {#related}

- [For teammates](/get-started/teammates): accepting an invite and testing a build
- [Upload from CI](/operate/ci-distribution): using an API-type token in CI
- [Agents](/operate/agents#remote-relay-authentication): connecting an agent with an Agent-type token
