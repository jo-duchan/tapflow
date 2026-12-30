---
title: REST API
description: "Full tapflow REST API reference under /api/v1: authentication and PAT scopes, roles, field formats, errors, and every endpoint for auth, invitations, password reset, apps, builds, webhooks, comments, team, tokens, profile, settings, recordings, runs and their videos, agents, device settings, sessions, Flow Capture, relay and logs."
---

# REST API

Every endpoint the relay serves under `/api/v1/`, with its authentication, request, response and errors. The API is at `http(s)://<relay-host>/api/v1/`, on the same address and port as the dashboard, which is built on it. To upload builds from CI step by step, see [Upload from CI](/operate/ci-distribution).

Most endpoints take and return JSON. An endpoint that takes `multipart/form-data` or raw bytes instead says so in its request, and one that returns a file or no body says so in its response.

## Authentication {#authentication}

Under each endpoint, an **Auth** line says what the request needs. It takes one of these forms:

| Auth | What the request needs |
|---|---|
| none | Nothing. |
| relay host only | Nothing, but the request must reach the relay on a loopback address (`localhost`) on the relay host. A request from that machine to its LAN address is refused, and so is one through a tunnel. |
| cookie | A signed-in dashboard session: the `tapflow_token` cookie that `POST /api/v1/auth/login` sets, valid for 7 days. A personal access token (PAT) is refused with `401`. |
| cookie or PAT (`<scope>`) | The cookie, or the header `Authorization: Bearer tflw_pat_<token>` with a PAT that has that scope. |

The same line names a **Role** when the endpoint needs one. An endpoint whose line names no **Role** accepts every role, and its notes say when it still limits what you can act on, such as only your own tokens.

A PAT is created in **Settings → Tokens**, which the dashboard shows to Admins, Developers and QA ([Team, roles & tokens](/operate/team-and-roles#tokens)): an API-type token (`view, builds:write`) or an Agent-type token (scope `agent`), which only an Admin can create. These are all the endpoints that accept a PAT:

| PAT scope | Endpoints |
|-----------|-----------|
| `builds:write` | `GET /builds`, `GET /builds/:id`, `POST /builds`, `POST /comments`, every webhook endpoint, every `POST` under `/runs` |
| `view` | `GET /apps`, `PUT` and `DELETE /device-favourites`, every `GET` under `/runs`, the three [session endpoints](#sessions), files under `/uploads/` (at the relay root, not under `/api/v1/`), device-session WebSockets opened from another machine |
| `agent` | The WebSocket connection of a tapflow agent on a host other than the relay host, accepted only while the member who created the token is an Admin |

Every other endpoint on this page that needs authentication takes the cookie only. When a request carries both, which one counts depends on the scope. On a `builds:write` endpoint a valid PAT decides and the cookie is not read, so a PAT without that scope gets `403` even next to a valid cookie. On a `view` endpoint a valid cookie decides and the PAT is not read. A PAT that is unknown, revoked or expired counts as no credential, so the request gets `401` unless it also carries a valid cookie.

A request that uses the cookie, carries no `Authorization` header and changes something (any method other than `GET`, `HEAD` or `OPTIONS`) is refused with `403` when its `Origin` header names a site the relay does not allow. Scripts that send a PAT are not affected.

## Roles {#roles}

A request authenticated with a PAT is subject to the token owner's current role. The endpoints that check roles read the role on every request, so a role change applies without signing in again or creating a new token.

A Viewer cannot change builds, apps, webhooks or run records. These return `403` for a Viewer: uploading or updating a build, scheduling or cancelling its deletion, creating, renaming, deleting, merging or splitting an app, every webhook endpoint (listing included) and every run-record write. A Viewer can still read builds and runs, post comments, upload recordings, use Flow Capture, star devices, and change their own profile, preferences and password. The API also lets a Viewer create an API-type token, although the dashboard shows **Settings → Tokens** only to Admins, Developers and QA. Endpoints for Admins only say so on their **Role** line.

## Field formats {#field-formats}

Timestamp strings come in two formats. Each example below shows the one its field uses.

| Format | Example | Notes |
|---|---|---|
| SQLite | `"2026-12-06 09:30:00"` | UTC, with no time zone marker. This form is not ISO 8601, so how a date parser reads it depends on the parser: V8's `new Date()`, for one, reads it as local time. Turn it into `"2026-12-06T09:30:00Z"` before parsing. |
| ISO 8601 | `"2026-12-06T09:30:00.000Z"` | UTC. |

A few fields are numbers of milliseconds since the Unix epoch instead, and their notes say so.

In the request and response shapes, `integer` is a whole number, and `number` may have a fraction. In a request, `required` and `optional` say which fields to send. In a response example, unless the note under it says otherwise, every field shown is present and not `null`. Sizes are in binary units: 1 MB is 1,048,576 bytes, and a field whose name ends in `_mb` counts these MB.

## Error responses

Errors return JSON in the form `{ "error": "..." }`. The exceptions answer in plain text: a recording download's errors, a recording upload's `400` for a missing file and its `500` when the upload cannot be read or written, and the `403` and `404` of files under `/uploads/`. A `416` has no body. Three errors from a flow run video upload add a `reason` field ([`POST .../video/chunks/:seq`](#post-api-v1-runs-id-flows-idx-video-chunks-seq)).

| Status | Meaning | Example |
|--------|---------|---------|
| `400` | A field is missing or invalid | `{ "error": "File required" }` |
| `401` | No valid cookie or PAT, or wrong credentials | `{ "error": "Unauthorized" }`, `{ "error": "Invalid credentials" }` |
| `403` | The role, scope or origin is not allowed | `{ "error": "Forbidden" }`, `{ "error": "Insufficient scope" }`, `{ "error": "Viewers have read-only access" }` |
| `404` | The resource does not exist | `{ "error": "Build not found" }` |
| `409` | Not possible in the current state | `{ "error": "Device is not booted" }` |
| `410` | A link or token that expired, was used or does not exist, or a flow run video the relay no longer keeps | `{ "error": "Invitation expired or not found" }` |
| `413` | The body is too large: a JSON body over 1 MB, or an upload over a limit the endpoint documents as `413`. Some uploads over their limit get `400` instead, as their notes say | `{ "error": "Body too large" }` |
| `415` | The file is not the image type the endpoint takes | `{ "error": "A thumbnail is a JPEG" }` |
| `416` | A `Range` request for a flow run video is outside the file. The response has a `Content-Range: bytes */<size>` header | (no body) |
| `429` | Too many failed sign-ins, with a `Retry-After` header. Only `POST /auth/login` returns it | `{ "error": "Too many attempts. Try again later." }` |
| `500` | Server error | `{ "error": "Internal server error" }` |
| `502` | The agent is offline or returned an error | `{ "error": "Agent offline" }` |
| `504` | The agent did not answer in time | `{ "error": "Screenshot timed out" }` |
| `507` | The relay host's disk is too full to store the file, or flow run video storage is full | `{ "error": "Relay storage for videos is full", "reason": "storage-full" }` |

Deleting a comment, a member or a token returns `204` with no body. Deleting an app or a webhook, and cancelling a scheduled build deletion, return `200 { "ok": true }`.

## Auth

### `GET /api/v1/auth/status`

Return whether the relay has an account yet, and whether this request can create the first one.

**Auth:** none

**Response `200`**

```json
{ "initialized": false, "canInitialize": true }
```

`initialized` is `true` once any account exists. `canInitialize` is `true` only when no account exists and the request comes from the relay host. It is `false` once an account exists, and also for a request from another machine, through a tunnel or not.

When both are `false`, the request came from another machine. Create the first account on the relay host: on the dashboard's `/setup` page opened there, with [`tapflow admin init`](/reference/cli#tapflow-admin-init), or, in Docker, with `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD`. [`POST /api/v1/auth/init`](#post-api-v1-auth-init) applies the same rule on its own.

### `POST /api/v1/auth/init`

Create the first account, an Admin.

**Auth:** relay host only

```
Body (JSON):
  email     string  required
  password  string  required (min 8 chars)
```

**Response `201`**

```json
{ "ok": true }
```

The response sets no cookie. Sign in with [`POST /api/v1/auth/login`](#post-api-v1-auth-login) afterwards. The email is stored trimmed and in lowercase.

A request that does not come from the relay host gets this `403`, whether or not an account exists:

```json
{ "error": "Initialization is only allowed from localhost. Run `tapflow admin init` on the relay host." }
```

From the relay host, a request gets `403 { "error": "Already initialized" }` once an account exists. A missing field returns `400 { "error": "email and password required" }`, and a short password returns `400 { "error": "Password must be at least 8 characters" }`.

### `POST /api/v1/auth/login`

Sign in, and set the `tapflow_token` cookie, valid for 7 days.

**Auth:** none

```
Body (JSON):
  email     string  required
  password  string  required
```

**Response `200`**

```json
{ "ok": true, "role": "Admin" }
```

The email is matched without regard to ASCII letter case or surrounding spaces. A wrong email or password returns `401 { "error": "Invalid credentials" }`, and a missing field returns `400 { "error": "email and password required" }`.

From the fifth failed sign-in in a row for the same client address and email, sign-in is locked for 1 second, and each further failure doubles the lock, up to 15 minutes. While the lock lasts, every attempt returns `429` with a `Retry-After` header, even with the right password. A successful sign-in resets the count.

### `POST /api/v1/auth/logout`

Sign out, and clear the `tapflow_token` cookie.

**Auth:** none

**Response `200`**

```json
{ "ok": true }
```

The relay does not revoke the cookie's token. A copy of it stays valid until it expires or the user's password changes.

### `GET /api/v1/auth/me`

Return the signed-in user.

**Auth:** cookie

**Response `200`**

```json
{
  "id": 1,
  "email": "admin@example.com",
  "displayName": "Admin",
  "avatarUrl": "/uploads/avatars/user-1.png",
  "role": "Admin",
  "flowCapture": true
}
```

`displayName` is never `null`: without a display name it is the part of the email before `@`. `avatarUrl` is `null` when there is no profile image. `flowCapture` says whether the relay captures this user's QA steps ([`PATCH /api/v1/me/preferences`](#patch-api-v1-me-preferences)).

### `POST /api/v1/auth/change-password`

Change the signed-in user's password.

**Auth:** cookie

```
Body (JSON):
  currentPassword  string  required
  newPassword      string  required (min 8 chars)
```

**Response `200`**

```json
{ "ok": true }
```

The response sets a new `tapflow_token` cookie for this browser. Every other browser signed in as this user is signed out, and the connections opened with those cookies are closed. The user's PATs keep working, and connections opened with a PAT, such as agents, CI and MCP clients, stay open.

A wrong current password returns `401 { "error": "Incorrect current password" }`. An account without a password returns `400 { "error": "No password set" }`.

## Invitations

### `GET /api/v1/invitations/verify`

Check whether an invitation token is valid.

**Auth:** none

```
Query:
  token  string  required (64-char hex)
```

**Response `200`**

```json
{ "role": "QA" }
```

`role` is the role the new account will get. An invitation is valid for 7 days. Returns `410 { "error": "Invitation expired or not found" }` when the invitation has expired, was already used or does not exist.

### `POST /api/v1/invitations/accept`

Accept an invitation, create the account, and set the `tapflow_token` cookie.

**Auth:** none

```
Content-Type: multipart/form-data

Fields:
  token         string  required
  password      string  required (min 8 chars)
  display_name  string  optional
File:
  avatar        file    optional (PNG or JPEG, max 2 MB)
```

**Response `200`**

```json
{ "ok": true }
```

The account gets the role and email from the invitation, and the invitation is marked as used. Without `display_name`, the display name is the part of the email before `@`, or `User` for an invitation without an email. An avatar in another format is ignored without an error.

An invitation never changes an existing account: when the invitation's email already has one, the request returns `409 { "error": "This email already has an account. Sign in instead." }`. An expired, used or unknown token returns `410`. An avatar over 2 MB returns `400 { "error": "Max 2MB for avatar" }`. More than 8 fields, a field over 16 KB or more than one file returns `413 { "error": "Body too large" }`.

## Password reset

### `GET /api/v1/auth/reset-password/verify`

Check whether a password reset token is valid.

**Auth:** none

```
Query:
  token  string  required
```

**Response `200`**

```json
{ "ok": true }
```

A reset token is valid for 2 hours after it is issued. Returns `410 { "error": "Token expired or not found" }` when the token has expired, was already used, was replaced by a newer link or does not exist.

### `POST /api/v1/auth/reset-password`

Set a new password with a reset token.

**Auth:** none

```
Body (JSON):
  token     string  required
  password  string  required (min 8 chars)
```

**Response `200`**

```json
{ "ok": true }
```

Every browser session of the user ends, so the user signs in again with the new password. The user's PATs are revoked, and every connection the user has open from another machine is closed, agents included. A client that used one of those PATs needs a new one. Any other unused reset links for the user stop working.

A token that has expired, was used, was replaced or does not exist returns `410`.

### `POST /api/v1/team/members/:id/send-reset`

Create a password reset link for a member, and email it when SMTP is configured.

**Auth:** cookie · **Role:** Admin

**Response `200`**

```json
{ "ok": true, "emailSent": true, "token": "3f9a…c41e", "resetUrl": "http://192.168.0.10:4000/reset-password?token=3f9a…c41e" }
```

`token` is a 64-character hex string. The link works once, for 2 hours. Creating a new link invalidates the member's previous reset links. `emailSent` is `false` when SMTP is not configured, when the member was invited without an email, or when the email could not be sent. `resetUrl` follows the same rules as `inviteUrl` in [`POST /api/v1/team/invite`](#post-api-v1-team-invite). When it is `null`, build the link as `<relay-url>/reset-password?token=<token>`.

Returns `404 { "error": "Member not found" }` when no member has that ID.

## Apps

### `GET /api/v1/apps`

Return all apps, each with a summary of its latest build.

**Auth:** cookie or PAT (`view`)

**Response `200`**

```json
{
  "items": [
    {
      "id": 7,
      "name": "My App",
      "bundle_id_key": "com.example.app",
      "bundle_ids": { "ios": "com.example.app", "android": "com.example.android" },
      "build_platforms": ["android", "ios"],
      "platform": "both",
      "created_at": "2026-05-01T00:00:00.000Z",
      "latest_build_id": 42,
      "version_name": "1.2.3",
      "build_number": "89",
      "status_label": "In Progress",
      "latest_uploaded_at": "2026-05-15 12:00:00"
    }
  ]
}
```

Apps are listed newest first. The latest build is the one uploaded last, and `latest_uploaded_at` is its upload time in the SQLite format. `created_at` is in the ISO 8601 format, except for apps created by older relay versions, which keep the SQLite format ([field formats](#field-formats)).

`bundle_ids` is the app's bundle ID per platform, `null` where it has none. `bundle_id_key` stays for older clients: it holds the iOS ID when the two differ, and is `null` when the app has no bundle ID. `build_platforms` lists the platforms the app has builds on, in alphabetical order, and is `[]` when it has none.

For an app with no builds, `latest_build_id`, `version_name`, `build_number`, `status_label` and `latest_uploaded_at` are `null`. `version_name` and `build_number` take any override set with [`PATCH /api/v1/builds/:id`](#patch-api-v1-builds-id), and can also be `null` for a build uploaded by an older relay version.

### `POST /api/v1/apps`

Create an app manually.

**Auth:** cookie · **Role:** Admin, Developer or QA

```
Body (JSON):
  name          string            required
  bundle_id_key string            required
  platform      ios|android|both  required
```

**Response `201`**

```json
{ "id": 7, "ok": true }
```

Create an app that uses the same bundle ID on iOS and Android once, with `both`. If the IDs differ, create it for one platform and upload the other platform's build with `app_id`. That build's bundle ID is added to the app when the app has no ID on that platform yet and no other app uses it.

If any app already uses the bundle ID, on any platform, the request returns `409 { "error": "App with this bundle ID already exists" }`. `__unknown__` is reserved and returns `400 { "error": "That bundle ID is reserved" }`. A missing field returns `400`, and a `platform` other than `ios`, `android` or `both` returns `400 { "error": "platform must be ios, android or both" }`.

### `PATCH /api/v1/apps/:id`

Rename an app.

**Auth:** cookie · **Role:** Admin, Developer or QA

```
Body (JSON):
  name  string  required
```

**Response `200`**

```json
{ "ok": true }
```

Returns `400 { "error": "name is required" }` for an empty name, and `404 { "error": "App not found" }` when the app does not exist.

### `DELETE /api/v1/apps/:id`

Delete an app and all its builds, with their comments, recordings and run records.

**Auth:** cookie · **Role:** Admin, Developer or QA

**Response `200`**

```json
{ "ok": true }
```

The build files, recordings, run screenshots, run videos and the images attached to its comments are removed from disk. Returns `404 { "error": "App not found" }` when the app does not exist.

### `POST /api/v1/apps/:id/merge`

Move one platform of another app (the source, `fromAppId`) into this one (the destination, `:id`).

**Auth:** cookie · **Role:** Admin, Developer or QA

```
Body (JSON):
  fromAppId  integer       required  the app to move from
  platform   ios|android   required  the platform to move
```

**Response `200`**

```json
{ "ok": true, "appId": 7, "removedAppId": 9 }
```

That platform's bundle ID and builds move together, and the builds' comments, recordings and run records go with them. The destination keeps its name. If the source is left with no bundle ID and no build on either platform, it is deleted. To undo a merge, split the platform out again with [`POST /api/v1/apps/:id/split`](#post-api-v1-apps-id-split). The deleted source's name is not restored.

`removedAppId` is the deleted source, and is left out when the source was not deleted. `fromAppId` also accepts a numeric string.

Errors:

- `409` when the moved platform has a bundle ID and the destination already has one on that platform.
- `409` when one platform of the source cannot be moved on its own: the source uses one bundle ID on both platforms, or has builds carrying the bundle ID of its other platform.
- `404` when either app does not exist.
- `400` when the source is the destination, when the source has nothing on that platform, or when either app is the one that collects builds whose bundle ID could not be read (`__unknown__`).

### `POST /api/v1/apps/:id/split`

Move one platform of this app into a new app, the reverse of a merge.

**Auth:** cookie · **Role:** Admin, Developer or QA

```
Body (JSON):
  platform   ios|android   required  the platform to move
  name       string        required  the new app's name
```

**Response `200`**

```json
{ "ok": true, "appId": 12 }
```

`appId` is the new app. That platform's bundle ID and builds move together, and the builds' comments, recordings and run records go with them. The new app is listed first in [`GET /api/v1/apps`](#get-api-v1-apps).

Errors:

- `400 { "error": "Nothing would stay behind" }` when this app has only that platform. It must keep the other one.
- `409` when this app uses one bundle ID on both platforms, or has builds carrying the bundle ID of its other platform.
- `404` when the app does not exist.
- `400` for an empty name, a platform this app has nothing on, or the app that collects builds whose bundle ID could not be read (`__unknown__`).

Uploads that name this app's `app_id` and carry the moved bundle ID go to the new app. An iOS build whose bundle ID could not be read follows `app_id`, so if the platform you moved had no bundle ID, point CI at the new app's `app_id`. An Android build whose package name could not be read is refused when it names an `app_id`.

## Builds

### `POST /api/v1/builds`

Upload a build.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

```
Content-Type: multipart/form-data

Fields:
  status        string   optional (Backlog|In Progress|Done|Rejected)
  label         string   optional (cut to 100 characters)
  version_name  string   optional (at most 100 characters)
  build_number  string   optional (at most 100 characters)
  app_id        integer  optional
  platform      string   optional (ignored)
File:
  file          file     required (any field name is accepted)
```

An iOS build is a `.zip` holding a `.app` folder (`.app.zip`), or a `.tar.gz` / `.tgz` simulator build. An Android build is an `.apk`. The relay reads the platform from the file type, not from `platform`. The file is at most 500 MB by default (`TAPFLOW_MAX_BUILD_BYTES` changes it).

::: warning iOS builds
`.ipa` files are not supported. Upload `.app.zip`, or the `.tar.gz` / `.tgz` a cloud simulator build produces. Build `.app.zip` with `xcodebuild -sdk iphonesimulator` and zip the `.app` folder.
:::

- `status` sets the initial review status. Omit it, or send any other value, to leave the status unset.
- `label` is free text that identifies the build in App Center, such as a branch name or `rc-1`. It is returned as `version_label`. The app is not named after it: when the build file has no app name, the file name is used.
- `version_name` and `build_number` replace the build file's values when the build is shown and grouped. The file is not changed. An empty value uses the file's.
- `label`, `version_name` and `build_number` are trimmed.
- `app_id` names an existing app for the build. How a build is assigned to an app is below.

How a build is assigned to an app, by whether the relay can read the bundle ID from the file:

| Bundle ID | `app_id` | The build joins |
|---|---|---|
| Read | Not sent | The app that has that bundle ID, or a new app named after the build when none does. |
| Read | Sent | The `app_id` app, when it has no bundle ID on the build's platform yet, no other app has the build's ID, and it is not the app that collects builds whose bundle ID could not be read. The ID is then added to the app. Otherwise, or when no app has that `app_id` (one a merge removed, for example), the app that has the bundle ID, as above. |
| Not read | Not sent | One app that collects every build whose bundle ID could not be read. |
| Not read | Sent | iOS: the `app_id` app, without adding an ID to it. Android: refused with `400`. When no app has that `app_id`: `404`. |

**Response `201`**

```json
{
  "id": 42,
  "app_id": 7,
  "name": "My App",
  "version_name": "1.2.3",
  "build_number": "89",
  "binary": { "version_name": "1.2.3", "build_number": "89" },
  "version_label": "rc-1",
  "bundle_id": "com.example.app",
  "status_label": "In Progress",
  "platform": "ios",
  "uploaded_at": "2026-12-06 09:30:00"
}
```

`version_name` and `build_number` are the values in use, which are the overrides when there are any. `binary` holds what was read from the build file. When `version_name` differs from `binary.version_name`, or `build_number` from `binary.build_number`, that value was overridden. `version_name`, `build_number`, the fields in `binary`, `version_label`, `bundle_id` and `status_label` are `null` when there is no value. This response has no `completed_at`, `delete_after` or `uploader`.

Errors:

- `400` when there is no file, the file is over the size limit, the file type is not one of the above (`.ipa` and `.aab` included), a `.zip` holds no `.app`, or `version_name` or `build_number` is longer than 100 characters.
- `404` when no app has that `app_id` and the bundle ID cannot be read.
- `507` when the relay host's disk is too full to store the file.

### `GET /api/v1/builds`

Return a page of builds.

**Auth:** cookie or PAT (`builds:write`)

```
Query:
  page      integer                                  optional (default: 0)
  limit     integer                                  optional (1–100, default: 20)
  q         string                                   optional (part of the version name or label)
  platform  ios|android                              optional
  status    Backlog|In Progress|Done|Rejected        optional
  app_id    integer                                  optional
  sort      uploaded_at|version_name|status_label    optional (default: uploaded_at)
  dir       asc|desc                                 optional (default: desc)
```

A `limit` outside 1–100 is clamped to that range. An unknown `sort` sorts by `uploaded_at`, and any `dir` other than `asc` sorts in descending order. `q` matches the version name in use or `version_label`.

**Response `200`**

```json
{
  "items": [
    {
      "id": 42,
      "app_id": 7,
      "name": "My App",
      "version_name": "1.2.3",
      "build_number": "89",
      "binary": { "version_name": "1.2.3", "build_number": "89" },
      "version_label": "rc-1",
      "status_label": "Done",
      "platform": "ios",
      "bundle_id": "com.example.app",
      "uploaded_at": "2026-12-06 09:30:00",
      "completed_at": "2026-12-07 14:00:00",
      "delete_after": null,
      "uploader": "Kim QA"
    }
  ],
  "total": 128
}
```

Each item has the fields of the upload response plus `completed_at`, `delete_after` and `uploader`. `completed_at` is the time the build was marked `Done`, or `null` when its status is not `Done`. A build uploaded with `status=Done` also has `completed_at: null` until its status is changed and set to `Done` again. `delete_after` is described under [`GET /api/v1/builds/:id`](#get-api-v1-builds-id). `uploader` is the uploader's display name, or the part of their email before `@` when they have none. It is `null` when no member account is linked to the upload. `total` is the number of builds that match the filters.

### `GET /api/v1/builds/:id`

Return a single build.

**Auth:** cookie or PAT (`builds:write`)

**Response `200`**

```json
{
  "id": 42,
  "app_id": 7,
  "name": "My App",
  "version_name": "1.2.3",
  "build_number": "89",
  "binary": { "version_name": "1.2.3", "build_number": "89" },
  "version_label": "rc-1",
  "status_label": "In Progress",
  "platform": "ios",
  "bundle_id": "com.example.app",
  "uploaded_at": "2026-12-06 09:30:00",
  "completed_at": null,
  "delete_after": "2026-12-13 09:30:00"
}
```

The fields are those of a list item without `uploader`. `delete_after` is the time after which the build's files and record are purged, or `null` when no deletion is scheduled. It does not depend on `status_label`: marking a build `Done` does not schedule deletion. An unknown build gets `404`.

### `PATCH /api/v1/builds/:id`

Update the status, label, version or build number of a build.

**Auth:** cookie · **Role:** Admin, Developer or QA

```
Body (JSON):
  status_label   Backlog|In Progress|Done|Rejected|null  optional
  version_label  string|null                             optional (at most 100 characters)
  version_name   string|null                             optional (at most 100 characters)
  build_number   string|null                             optional (at most 100 characters)
```

Text fields are trimmed. An empty or `null` `version_label` removes the label. An empty or `null` `version_name` or `build_number` goes back to the build file's value, and a value equal to the file's is stored as not overridden.

**Response `200`**

```json
{ "ok": true }
```

Setting the status to `Done` sets `completed_at`, and moving it away from `Done` clears it. A change into `Done` or `Rejected` notifies the [webhooks](#webhooks). Setting the status a build already has notifies no one.

Returns `400` for an unknown `status_label`, for a text field that is longer than 100 characters or is not text, and for a body with none of the four fields. Returns `404` for an unknown build.

### `POST /api/v1/builds/:id/schedule-deletion`

Schedule the build for deletion.

**Auth:** cookie · **Role:** Admin, Developer or QA

**Response `200`**

```json
{ "ok": true, "delete_after": "2026-12-13 09:30:00" }
```

The relay sets `delete_after` to now plus `TAPFLOW_BUILD_TTL_DAYS` (default 7 days). The relay purges builds whose `delete_after` has passed when it starts and then once a day, so the files and record go within a day after that time. An unknown build gets `404`.

### `DELETE /api/v1/builds/:id/schedule-deletion`

Cancel a scheduled deletion and clear `delete_after`.

**Auth:** cookie · **Role:** Admin, Developer or QA

**Response `200`**

```json
{ "ok": true }
```

An unknown build gets `404`.

### `DELETE /api/v1/builds/:id`

Delete a build now, with its comments, comment attachments, recordings and flow run records, and their files.

**Auth:** cookie · **Role:** Admin, Developer or QA

```
Query:
  force  true|false  optional (default false)
```

**Response `204`** with no body.

Without `force`, the relay refuses a build that is in use with `409` and says why:

```json
{
  "error": "Build is in use",
  "reason": "build-in-use",
  "blockers": [
    { "reason": "install-pending", "message": "Build is currently being installed on a device" }
  ]
}
```

| `reason` | The build is |
|---|---|
| `install-pending` | being installed on a device |
| `session-active` | installed on a device someone holds |
| `session-waiting` | installed on a device waiting for its tester to come back |
| `session-watched` | installed on a device someone is watching |
| `run-active` | used by a flow run that is still running |
| `video-upload` | the subject of a run video that is still being uploaded, including for up to 120 seconds after the run finishes, while the video's last part can still arrive |
| `recording-upload` | the subject of a recording that is still being uploaded |

A device an AI agent borrowed while its tester is away is reported with both `session-active` and `session-waiting`. `message` is for people and can change; check `reason` in code. With `force=true` the relay deletes the build anyway. An install of it that is still running ends with an error, and a flow run, recording or video upload for it gets `404` on its next request. An app already installed on a device keeps running.

A deleted build's id is never given to a later build. Returns `400` for a `force` other than `true` or `false` and `404` for an unknown build. An API token cannot delete builds.

## Webhooks

Manage the endpoints the relay notifies when a build's review status changes to **Done** or **Rejected** through [`PATCH /api/v1/builds/:id`](#patch-api-v1-builds-id), which the dashboard uses. A status sent with an upload notifies no one. Endpoints registered in `tapflow.config.json` are not listed here and cannot be changed through the API. A webhook URL is often a secret in itself, so a Viewer gets `403` from every webhook endpoint, listing included. Payloads and signature verification are covered in [Review webhooks](/operate/webhooks).

### `GET /api/v1/webhooks`

Return the registered webhooks.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

**Response `200`**

```json
{
  "webhooks": [
    { "id": 1, "url": "https://ci.internal/hooks/tapflow", "enabled": true, "has_secret": true, "created_at": "2026-12-06 09:30:00" }
  ]
}
```

The secret itself is never returned. `has_secret` is `true` when a non-empty secret is set.

### `POST /api/v1/webhooks`

Register a webhook.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

```
Body (JSON):
  url      string        required (http or https)
  secret   string|null   optional (HMAC signing secret)
  enabled  boolean       optional (default: true)
```

**Response `201`**

```json
{ "id": 2, "url": "https://ci.internal/hooks/tapflow", "enabled": true, "has_secret": true, "created_at": "2026-12-06 09:30:00" }
```

Only `enabled: false` disables the webhook. Returns `400` when `url` is missing, is not a valid `http` or `https` URL, contains credentials, or names a host the relay refuses to send to ([Where webhooks can go](/operate/webhooks#security)). Only the host name is checked at registration.

### `PATCH /api/v1/webhooks/:id`

Update a webhook.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

```
Body (JSON):
  url      string        optional (http or https)
  secret   string|null   optional (null removes the secret)
  enabled  boolean       optional
```

**Response `200`**

```json
{ "id": 2, "url": "https://ci.internal/hooks/tapflow", "enabled": false, "has_secret": false, "created_at": "2026-12-06 09:30:00" }
```

Only the fields the body carries change. A new `url` is checked as in `POST`. Returns `400` when the body has none of the three fields, and `404` when the webhook does not exist.

### `DELETE /api/v1/webhooks/:id`

Delete a webhook.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

**Response `200`**

```json
{ "ok": true }
```

Returns `404` when the webhook does not exist.

## Comments

### `GET /api/v1/comments`

Return the comments on a build, oldest first.

**Auth:** cookie

```
Query:
  build_id  integer  required
```

**Response `200`**

```json
[
  {
    "id": 1,
    "body": "Login button is not tappable",
    "created_at": "2026-12-06T09:30:00Z",
    "author": "Kim QA",
    "authorAvatarUrl": "/uploads/avatars/user-3.png",
    "attachments": [
      { "id": 3, "file_path": "/uploads/comments/...", "mime": "image/png" }
    ]
  }
]
```

`created_at` is ISO 8601 without milliseconds, except for comments posted on older relay versions, which keep the SQLite format. `author` is the author's display name, or the part of their email before `@` when they have none. `authorAvatarUrl` is `null` when there is no profile image. `body` is `""` for a comment that is only an image. `attachments` is `[]` when there is none. A missing `build_id` gets `400`. An unknown build returns `[]`.

### `POST /api/v1/comments`

Post a comment, optionally with one image.

**Auth:** cookie or PAT (`builds:write`)

```
Content-Type: multipart/form-data

Fields:
  build_id  integer  required
  body      string   optional (required when no image is attached)
File:
  attachment  image  optional (PNG, JPEG or WebP; 5 MB by default)
```

Every role can post, Viewer included. A comment needs a non-blank `body`, an image, or both. The relay keeps an attachment only if its part's `Content-Type` is PNG, JPEG or WebP and its bytes are a whole file of that kind. Any other attachment is dropped: the comment is saved without it when it has a `body`, and refused with `400` when it does not. An image over the size limit refuses the whole comment. Only the first file part is kept as the attachment.

**Response `201`**

```json
{
  "id": 1,
  "body": "Login button is not tappable",
  "created_at": "2026-12-06T09:30:00Z",
  "author": "Kim QA"
}
```

`created_at` and `author` are filled in as in the list above. This response has no `authorAvatarUrl` or `attachments`.

Errors:

- `400` when `build_id` is missing, when there is neither a `body` nor a kept image (a comment whose only content was a dropped attachment included), and when the image is over the limit (5 MB by default, `TAPFLOW_MAX_COMMENT_BYTES`).
- `404` for an unknown build.
- `507` when the relay host's disk is too full to store the image.

### `DELETE /api/v1/comments/:id`

Delete a comment.

**Auth:** cookie

**Response `204`** (no body)

Only the comment's author or an Admin can delete it. Anyone else gets `403`. An unknown comment gets `404`. The attachment's file is removed from disk too, so its `/uploads/` URL stops answering.

## Team

### `GET /api/v1/team/members`

Return all members, in the order they joined.

**Auth:** cookie · **Role:** Admin

**Response `200`**

```json
[
  {
    "id": 1,
    "email": "admin@example.com",
    "display_name": "Admin",
    "role": "Admin",
    "joined_at": "2026-12-06 09:30:00"
  }
]
```

`display_name` is `null` when the member has not set one. A member invited without an email has a made-up address ending in `@tapflow.local`.

### `POST /api/v1/team/invite`

Invite a team member.

**Auth:** cookie · **Role:** Admin

```
Body (JSON):
  email  string                       optional (omit to send no invitation email)
  role   Admin|Developer|QA|Viewer    optional (default: QA)
```

**Response `201`**

```json
{ "token": "abc123...", "emailSent": true, "inviteUrl": "http://192.168.0.10:4000/invite?token=abc123..." }
```

Invitations expire after **7 days**. A `role` that is not one of the four becomes `QA`. Returns `409` when `email` already belongs to a member, whatever its letter case.

`emailSent` is `false` when SMTP is not configured, `email` is omitted, or sending fails. Use `inviteUrl` to send the invitation yourself. When it is `null`, build the link from the address teammates use to reach the relay: `<relay-url>/invite?token=<token>`.

`inviteUrl` is the link the invitation email carries, with one difference: when there is no address a teammate can open, the email falls back to a `localhost` link while `inviteUrl` is `null`. It is built from the tunnel's `publicUrl`, otherwise `relay.url` (`TAPFLOW_RELAY_URL`). When `tapflow start` or `tapflow relay start` runs the tunnel, the tunnel's `publicUrl` is the address the tunnel got, including one Tailscale detected. A standalone relay uses the configured value. An `http://` tunnel address is not used when the relay serves HTTPS. `inviteUrl` is `null` when there is no candidate, or when the only one is an address a teammate cannot open, such as `localhost`.

### `GET /api/v1/team/invitations`

Return pending invitations, soonest to expire first. A pending invitation has not been used, revoked or expired.

**Auth:** cookie · **Role:** Admin

**Response `200`**

```json
[
  {
    "id": 1,
    "email": "qa@example.com",
    "role": "QA",
    "created_at": "2026-12-06T09:30:00.000Z",
    "expires_at": "2026-12-13T09:30:00.000Z",
    "invited_by": 1,
    "inviter_email": "admin@example.com",
    "inviter_display_name": "Admin"
  }
]
```

The token is never returned. `email` is `null` for an invitation made without one. `created_at`, `invited_by`, `inviter_email` and `inviter_display_name` are `null` for invitations made before the relay recorded who sent them.

### `DELETE /api/v1/team/invitations/:id`

Revoke a pending invitation. Its link stops working at once.

**Auth:** cookie · **Role:** Admin

**Response `204`** (no body)

An invitation that was already used, revoked or expired, or that does not exist, gets `404`.

### `PATCH /api/v1/team/members/:id`

Change a member's role.

**Auth:** cookie · **Role:** Admin

```
Body (JSON):
  role  Admin|Developer|QA|Viewer  required
```

**Response `200`**

```json
{ "ok": true }
```

Returns `400` when `role` is not one of the four, and `404` when the member does not exist. Changing a member to a role other than Admin revokes the pending invitations recorded as sent by them. Older invitations with no recorded sender (`invited_by` is `null`) are not revoked this way; an Admin must revoke them from the pending invitations list.

### `DELETE /api/v1/team/members/:id`

Delete a member.

**Auth:** cookie · **Role:** Admin

**Response `204`** (no body)

The member's PATs are revoked with them, the pending invitations recorded as sent by them are revoked, and the member's open connections, agents included, are closed. Older invitations with no recorded sender (`invited_by` is `null`) are not revoked this way; an Admin must revoke them from the pending invitations list. Deleting yourself gets `400`. An unknown member gets `404`.

## Tokens (Personal Access Tokens) {#tokens-personal-access-tokens}

### `GET /api/v1/tokens`

Return your own PATs, newest first.

**Auth:** cookie

**Response `200`**

```json
[
  {
    "id": 1,
    "name": "GitHub Actions",
    "scope": "view,builds:write",
    "last_used_at": "2026-12-06 09:30:00",
    "expires_at": "2027-01-05T09:00:00.000Z",
    "created_at": "2026-12-06 09:00:00"
  }
]
```

The list holds only the caller's tokens, even when the caller is an Admin. `last_used_at` is `null` until the token is first used, and `expires_at` is `null` for a token with no expiry. `expires_at` is ISO 8601, while `created_at` and `last_used_at` are SQLite format.

### `POST /api/v1/tokens`

Create a PAT.

**Auth:** cookie

```
Body (JSON):
  name             string  required
  expires_in_days  number  optional (0 or more; omit, null or 0 for no expiry)
  scope            string  optional (comma-separated; default: view,builds:write)
```

**Response `201`**

```json
{ "token": "tflw_pat_abc123..." }
```

The token value is returned **only once**, at creation time.

- `name` is trimmed. A blank `name` gets `400`.
- `expires_in_days` takes a number of days, fractions included. A numeric string such as `"30"` works too. The API sets no maximum, while the dashboard offers 1–365 days. A value that is not a finite number (an empty string included), is negative, or gives an expiry beyond the range a date can represent gets `400`.
- `scope` accepts `view`, `builds:write` and `agent`. Any other value gets `400`. An empty `scope` uses the default. A tapflow agent on a host other than the relay host connects with the `agent` scope (an Agent-type token). Only an Admin can create one, and any other role gets `403`.

### `DELETE /api/v1/tokens/:id`

Revoke one of your own PATs immediately.

**Auth:** cookie

**Response `204`** (no body)

Connections opened with the token are closed. Another member's token, or an unknown one, gets `404`.

## Profile

### `PATCH /api/v1/profile`

Update your own profile.

**Auth:** cookie

```
Content-Type: multipart/form-data

Fields:
  display_name  string  optional
File:
  avatar        image   optional (PNG or JPEG, at most 2 MB)
```

`display_name` is trimmed, and a blank one removes the display name. An avatar of another type is ignored.

**Response `200`**

```json
{ "ok": true }
```

Returns `400` when neither field is sent or the avatar is over 2 MB, and `507` when the relay host's disk is too full to store the avatar.

### `PATCH /api/v1/me/preferences`

Change your own Flow Capture setting.

**Auth:** cookie

```
Body (JSON):
  flowCapture  boolean  required
```

**Response `200`**

```json
{ "flowCapture": false }
```

This is **Capture my steps** in the dashboard. The relay stores only this boolean for the user, `true` by default. When it is `true`, the relay captures the taps, swipes and typing this user does in the dashboard, in memory, until the capture ends ([Limits](/testing/flow-capture#limits)). Setting it to `false` also discards the steps already captured. What tapflow reads on the device while recording, and how a password field is handled, are covered in Flow Capture's [What tapflow reads on the device](/testing/flow-capture#what-tapflow-reads) and [Secrets](/testing/flow-capture#secrets) sections.

Returns `400` when `flowCapture` is not a boolean or the body is not valid JSON.

## Settings {#settings}

### `GET /api/v1/settings`

Return the team settings.

**Auth:** cookie

**Response `200`**

```json
{
  "team_name": "My Team",
  "logo_url": "/uploads/team/logo.png",
  "video_pass_retention_days": 3,
  "video_storage_cap_mb": 20480,
  "video_usage_bytes": 5368709120,
  "video_effective_cap_bytes": 21474836480
}
```

`logo_url` is `null` when there is no logo. The `video_*` fields are the [flow run videos](#run-videos) policy, all integers. `video_usage_bytes` is what videos use now. `video_effective_cap_bytes` is the smaller of the storage setting and the room the disk has. That room is the current usage plus the free space above the [disk floor](#run-videos).

### `PATCH /api/v1/settings`

Update the team settings.

**Auth:** cookie · **Role:** Admin

```
Content-Type: multipart/form-data

Fields:
  team_name                  string   optional
  video_pass_retention_days  integer  optional (0–365; days passed flows' videos are kept)
  video_storage_cap_mb       integer  optional (100–10485760; storage for videos in MB)
File:
  logo                       image    optional (PNG or JPEG, at most 2 MB)
```

`team_name` is trimmed, and a blank one is ignored. A logo of another type is ignored.

**Response `200`**

```json
{ "ok": true }
```

Returns `400` when a `video_*` field is not a whole number in its range or the logo is over 2 MB, and `507` when the relay host's disk is too full to store the logo.

## Recordings

### `POST /api/v1/recordings/upload`

Upload a screen recording.

**Auth:** cookie

```
Content-Type: multipart/form-data
Query:
  sessionId  string   optional
  buildId    integer  optional  (non-negative)
File:
  file       file     required (any field name, sent with a file name, a video such as WebM or MP4)
```

**Response `200`**

```json
{ "url": "/api/v1/recordings/abc123.webm" }
```

The relay takes one file per request. A recording can be listed and downloaded for **72 hours** after upload. The relay deletes expired recordings when it starts and then once a day, so the file is removed between 72 and 96 hours after upload.

Errors:

- `400` when `buildId` is not a non-negative integer (`-1` or `1.5`), and `404` when no build has that id. Both come before the relay stores anything. An empty `buildId=` is treated as if it were left out.
- `400` (plain text) when there is no file.
- `413` when the file is over the limit, 2 GB by default (`TAPFLOW_MAX_RECORDING_BYTES`).
- `507` when the relay host's disk is too full to store the file.
- `500` (plain text) when the relay cannot read or store the upload.

### `GET /api/v1/recordings`

Return the recordings that have not expired, newest first.

**Auth:** cookie

```
Query:
  buildId  integer  optional
```

**Response `200`**

```json
[
  {
    "id": 1,
    "url": "/api/v1/recordings/abc123.webm",
    "sessionId": "sess_xxx",
    "fileSize": 1048576,
    "mime": "video/webm",
    "createdAt": "2026-12-06 09:30:00",
    "expiresAt": "2026-12-09 09:30:00"
  }
]
```

The list holds every member's recordings. `sessionId` is `null` when the upload named no session. `fileSize` is in bytes.

### `GET /api/v1/recordings/:filename`

Download a recording file.

**Auth:** cookie

**Response `200`**: the file, sent as an attachment (`Content-Disposition: attachment`) with the type it was uploaded as.

Errors are plain text. `400` for an invalid file name. `404` when the recording does not exist or has expired. A download attempt on an expired recording deletes it.

## Runs {#runs}

When `tapflow flow run` has an API-type token whose owner is not a Viewer, it writes a record of each run ([Recording runs](/automation/runs#recording)). The dashboard's [Flow Runs](/automation/runs) page reads these records, and the read endpoints below let you build your own CI dashboard on them.

Only the user who created a run can write to it. A run created with a PAT takes writes from that PAT only. A run created with the cookie takes writes from that user's cookie or any of that user's PATs with `builds:write`. The write endpoints return these errors:

- `404` `Run not found` for an unknown run, and `404` `No such flow in this run` for an `idx` outside the run's flows (flow report, start, and the video writes).
- `403` `Only the run that created this record may write to it` for a credential the rule above does not allow.
- `409` `Run already finished` once the runner has sent `finish`. A run the relay closed (`finishedBy: "relay"`) still takes run writes, `finish` included.

JSON bodies are capped at 1 MB, and a body that is not a JSON object gets `400`. The video `open` and `end` bodies are capped at 16 KB instead.

A run with a build is deleted with that build. A run created without one is deleted by the relay's daily cleanup once 7 days have passed since it was created.

### `POST /api/v1/runs`

Create a run record.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

```
Body (JSON):
  client          string   required  (1 to 200 characters) The runner's WebSocket ?client= value. The run counts as in progress while that socket is open
  flows           array    required  (at most 500) The flows to run: [{ name: string required, file: string optional }]. name and file are cut to 500 characters
  buildId         integer  optional  (non-negative) The build under test. null counts as not given
  ci              object   optional  { provider?, branch?, commit?, jobUrl? }. Any object marks the run as a CI run. provider, branch and commit are cut to 50, 500 and 100 characters. jobUrl is kept only for an http(s) address
  serviceTier     object   optional  { name: "stock" | "lean" | "slim", keep: [feature] } the run asked its device to boot with, both fields required. Recorded as requested, before any device boots. Dropped when it does not have this shape
  resetRequested  boolean  optional  Whether the run asked for its device to be reset. With it, a run that asked for a reset but never reported one differs from a run that asked for none
```

**Response `201`**

```json
{ "id": "3f2b0c7e-8a41-4b5e-9d0f-1c2d3e4f5a6b" }
```

A `buildId` that is not a non-negative integer or names no build gets `400` `buildId does not name a build`. A flow entry without a non-empty `name` gets `400` `every flow needs a name`.

The relay closes the run when the runner's socket closes. A run whose runner went away without a close, as across a relay restart, is closed when it has had no write for 60 seconds and its runner is not connected. That check runs when runs are read and in the daily cleanup, not on a timer.

### `POST /api/v1/runs/:id/device`

Report what booting the device found: whether it was already up, and what was reset. The runner sends it as soon as the boot answers, so a run that then fails to install or is cancelled still has it.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

```
Body (JSON):
  sessionId   string   optional  The session holding the device. A run on several devices keeps one entry per session
  deviceId, deviceName  string  optional  Kept only with sessionId
  cold        boolean  optional  false when the device was already up
  runReset    object   optional  { done: [item], failed: [item] }. Unknown items are dropped. Dropped when it does not have this shape
```

**Response `200`**

```json
{ "ok": true }
```

Reporting again with the same session replaces that device's entry. For the first device, or for a report without `sessionId`, it also replaces the run's top-level `cold` and `report`, so a `cold` left out disappears from them. A field of the wrong type is dropped, not refused.

### `POST /api/v1/runs/:id/flows/:idx/start`

Say that flow `idx` started on a device. The dashboard shows a flow reported this way as running on that device. A flow whose result is already reported is not changed.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

```
Body (JSON):
  sessionId   string  required  The session of the device running the flow
  deviceId, deviceName  string  optional
```

**Response `200`**

```json
{ "ok": true }
```

A body without `sessionId` gets `400` `sessionId is required`.

### `POST /api/v1/runs/:id/flows/:idx`

Report the result of flow `idx`. Reporting the same flow again replaces it.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

```
Body (JSON):
  status          string   required  "passed" | "failed" | "skipped"
  skipReason      string   required when skipped, otherwise left out or null  "app-mismatch" | "tag-filter"
  durationMs      integer  required  (non-negative)
  steps           array    required  (at most 1000) The flow's steps, fields below
  failureKind     string   optional  (cut to 50 characters) The runner sends "product" or "environment". Not kept for a skipped flow
  failureMessage  string   optional  (cut to 4000 characters) For a skipped flow, why it was skipped, in words
  deviceId, deviceName, platform  string  optional
  screenshotMissed  boolean  optional  true when the runner tried to take a screenshot and got none
  retries         array    optional  The attempts after a first one that failed, at most 10: [{ status, durationMs, failureKind?, failureMessage? }]. status is then how the last attempt ended, and every other field is the first attempt's. An entry whose status is not "passed" or "failed" is dropped

Each step (JSON):
  status       string   required  "passed" | "failed" | "skipped"
  index        integer  optional  (non-negative) Default: the step's position in steps
  name         string   optional  Default: ""
  durationMs   integer  optional  (non-negative) Default: 0
  message      string   optional  (cut to 2000 characters)
  reach        string   optional  "verified" | "delivered" | "unchecked". Dropped when it is another value
  reachNote    string   optional  Kept only when reach is "unchecked"
  effect       string   optional  "confirmed" | "failed". Dropped when it is another value
  suggestions  array    optional  Kept only on a failed step, at most 3: [{ yaml, element: { role, label, identifier? } }]. A suggestion is dropped unless yaml starts with "tapOn: ", "turnOn: " or "turnOff: " and is at most 600 characters, and role, label and identifier are at most 50, 200 and 200 characters
  anchorFailure  object  optional  Kept only on a failed step: { reason, missing?, expect }. reason is "not-shown", with missing holding the anchors still missing, or "already", without it. missing and expect are { appear?, gone? }, each a list of 1 to 8 anchors { id?, text?, role?, checked?, selected?, ignoreNumbers? } that each have id or text. ignoreNumbers is true or absent, and only on an appear anchor with text. Dropped whole when it holds another key, an id or text over 200 characters, or a missing anchor that expect does not have
  load         object   optional  Kept only on a failed step: { screenReads, slowestReadMs?, hostCpuPercent? }. slowestReadMs is a non-negative integer, kept only when screenReads is above 0. hostCpuPercent is 0 to 100. A value that does not fit is dropped, and the whole object when neither of the two is left
```

**Response `200`**

```json
{ "ok": true }
```

A flow reported as `passed` with `retries` is flaky, and the response adds `"flaky": true`. A relay that predates retries leaves it out and keeps the flow as an ordinary pass.

`skipped` is a flow the runner did not run: `app-mismatch` when the flow's `appId` differs from the build's bundle ID, `tag-filter` when the tag options left it out. A `skipReason` on a flow that is not skipped gets `400`. A flow already reported as `passed` or `failed` cannot be reported as skipped (`409`).

### `POST /api/v1/runs/:id/flows/:idx/screenshot`

Upload the screenshot of a reported flow: the screen it failed on, or the screen a passed flow ended on.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

The body is the image bytes as they are. The relay tells PNG from JPEG by the first bytes.

**Response `200`**

```json
{ "ok": true }
```

A flow not reported yet gets `404` `Report the flow before its screenshot`, and a skipped flow gets `409` `A skipped flow has no screenshot`. A body over 5 MB gets `413`, a body that is not a PNG or JPEG gets `415`, and a full relay disk gets `507`. For `413`, `415` and `507`, the relay records the reason on the flow as `screenshotNote`, unless the flow already has a screenshot.

### `POST /api/v1/runs/:id/finish`

Finish the run.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

```
Body (JSON):
  status        string   required  "passed" | "failed" | "aborted"
  exitCode      integer  required  (non-negative)
  failureKind   string   optional  (cut to 50 characters) The runner sends "product" or "environment"
  errorMessage  string   optional  (cut to 4000 characters) For example why the run failed before any flow started
```

**Response `200`**

```json
{ "ok": true }
```

A second `finish` gets `409` `Run already finished`.

### `GET /api/v1/runs`

List run records, newest first.

**Auth:** cookie or PAT (`view`)

```
Query:
  ci      "1" | "0"  optional  CI runs only / local runs only. Any other value is ignored
  status  string     optional  running | passed | failed | aborted
  flow    string     optional  Part of a flow's name, ignoring the case of ASCII letters
  build   integer    optional  (non-negative)
  before  string     optional  nextCursor from a previous answer: the page of older runs
  after   string     optional  prevCursor from a previous answer: the page of newer runs
  limit   integer    optional  Default 50, at most 100
```

**Response `200`**

```json
{
  "items": [
    {
      "id": "3f2b0c7e-8a41-4b5e-9d0f-1c2d3e4f5a6b",
      "status": "failed",
      "finishedBy": "client",
      "failureKind": "product",
      "errorMessage": null,
      "exitCode": 1,
      "isCi": true,
      "ci": { "provider": "github", "branch": "main", "commit": "abc1234", "jobUrl": "https://github.com/acme/app/actions/runs/1" },
      "serviceTier": null,
      "deviceReset": null,
      "build": { "id": 7, "appName": "Coffee", "versionName": "1.2.0", "buildNumber": "42", "platform": "ios" },
      "createdBy": "ci-bot",
      "flowsTotal": 2,
      "flowsPassed": 1,
      "flowsFailed": 1,
      "flowsFlaky": 0,
      "flowsSkipped": 0,
      "createdAt": "2026-12-06 09:30:00",
      "finishedAt": "2026-12-06 09:31:05"
    }
  ],
  "nextCursor": "41",
  "prevCursor": null
}
```

A `build`, `before` or `after` that is not a non-negative integer gets `400`. An empty `build`, `before`, `after` or `ci` counts as not given, while an empty `status` matches no run. A `limit` over 100 is lowered to 100, and one that is not a positive integer counts as 50.

`nextCursor` is `null` when there are no older runs, and `prevCursor` when there are no newer ones. `finishedBy`, `failureKind`, `errorMessage`, `exitCode` and `finishedAt` are `null` until the run finishes. `failureKind` and `errorMessage` can stay `null` after it. `ci` is `null` for a local run, and its fields are `null` when the runner did not send them. `serviceTier`, `deviceReset`, `build` and `createdBy` can be `null`. In `build`, `appName`, `versionName`, `buildNumber` and `platform` can be `null`.

`flowsFlaky` is how many of `flowsPassed` passed only on a retry.

`finishedBy: "relay"` means the relay closed the run because its runner was gone before it sent `finish` ([`POST /api/v1/runs`](#post-api-v1-runs) says when). Such a run has `status: "aborted"`, `failureKind: "holder-lost"` and `errorMessage: "The flow runner disconnected before the run finished"`. The [Flow Runs](/automation/runs#statuses) page shows `aborted` as **Cancelled**, and a `failed` run whose `failureKind` is `environment` as **Environment problem**.

### `GET /api/v1/runs/:id`

One run with each flow's result.

**Auth:** cookie or PAT (`view`)

The response has the list item's fields except `flowsPassed`, `flowsFailed`, `flowsFlaky` and `flowsSkipped`, plus:

- `deviceReset`: what the run asked for and what the runner reported about resetting its device. It is `null` for a run from a runner that predates resets. `requested` says whether the run asked. Once the boot is reported, `booted: true` is added, with `cold` and `report` when the runner sent them. When the runner names its sessions, `devices` holds `sessionId`, `deviceId`, `deviceName`, `cold` and `report` for each device. With several devices, the fields beside `devices` are the first device's. List items carry this field too.
- `flows`: in the planned order. Every flow carries `idx`, `name`, `file`, `status` and `video`.
  - A reported flow carries `status` (`passed` or `failed`), `steps`, `device`, `durationMs`, `failureKind`, `failureMessage`, `hasScreenshot` and `screenshotNote`. `device` is `{ id, name, platform }`, or `null` when the runner sent no `deviceId`.
  - `screenshotNote` is the reason a flow has no screenshot: `too-large`, `not-image` or `storage-full` when the relay refused the upload, `not-taken` when the runner tried to take one and got none. It is `null` when the flow has a screenshot or no reason is known.
  - A flow that was run again carries `retries`, and `flaky: true` when it passed on one. Its other fields except `status` are the first attempt's.
  - A skipped flow carries `status: "skipped"`, `skipReason` and a `failureMessage` that says why.
  - `video` is `{ ended, endReason, evicted, notRecorded, bytes }`, or `null` when the flow has none. `notRecorded` says why the runner could not keep one (`jpeg`, `no-keyframe`).
  - A flow not reported yet is `running` (in progress now) or `pending` on a run in progress, and `not-run` on a finished one. A `running` flow whose start the runner reported carries `device` (`id`, `name`, `sessionId`). On a run from a runner that does not report starts, the first flow not reported yet is shown as `running`.
- `watchSessionId`: the session the runner holds now, for the [watch link](/automation/runs#watch-a-run) address. It is `null` unless the run is in progress.
- `watchSessionIds`: every session the runner holds now, one per device on a run across several. It is empty unless the run is in progress.

An unknown run gets `404` `Run not found`.

### `GET /api/v1/runs/:id/flows/:idx/screenshot`

Return the flow's screenshot.

**Auth:** cookie or PAT (`view`)

**Response `200`**: an `image/png` or `image/jpeg` body, with `Cache-Control: private, max-age=3600`

A flow with no screenshot gets `404`.

## Flow run videos {#run-videos}

Each flow's video, uploaded by the runner as the flow runs. The runner opens a video (`open`), sends numbered chunks (`chunks`) and ends it (`end`). The dashboard reads the chunk list (`index`) and fetches the file, which also answers byte ranges.

Writes follow the same rules as the [run endpoints](#runs), with two differences. Video writes for any flow are still taken for 120 seconds after the runner's `finish`, so the end of the last flow's video can arrive. Once the relay closes a run (`finishedBy: "relay"`), its videos count as ended (`runner-lost`), and chunks get `409`.

The relay removes videos in two cases. Both apply only to videos that have ended, on runs that have finished. A flaky flow's video shows the attempt that failed, so it counts as a failed flow's, not a passed one's:

- A passed flow's video is removed once it is older than the retention window (default 3 days).
- When storage is full, the relay removes videos to make room: passed flows' videos first, oldest first, then the others, oldest first. Storage is full when the videos would pass the storage cap (default 20480 MB, that is 20 GB), or when the relay host's free disk space would drop below 1 GB or 10% of the disk, whichever is larger.

The retention window and the storage cap are [team settings](#settings). The disk floor is fixed.

### `POST /api/v1/runs/:id/flows/:idx/video/open`

Open a flow's video.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

The body is the video's metadata as a JSON object, up to 16 KB. `formatVersion` must be `1`. The rest is the runner's, stored as given.

**Response `201`**

```json
{ "ok": true, "nextSeq": 0 }
```

Opening a video that is already open answers `200` with the `nextSeq` to send next. A video ended with `end`, or no longer kept, gets `409` `Video already ended`. A video that counts as ended only because the relay closed its run (`runner-lost`) still answers `200` here, but its chunks get `409`. Once the runner finished the run more than 120 seconds ago (`truncated`), opening the video and sending chunks both get `409` `Run already finished`. A body over 16 KB gets `413` `Video metadata too large`, and a `formatVersion` other than `1` gets `400` `Unsupported video format version`.

### `POST /api/v1/runs/:id/flows/:idx/video/chunks/:seq`

Send chunk `seq`, from 0 to 10000.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

The body is the chunk's bytes as they are, from 1 byte up to 8 MB.

```
Headers:
  X-Start-Ms  integer  required  (non-negative) The chunk's first record on the video's clock, in ms
  X-Keyframe  string   optional  "1" when the chunk starts with a keyframe decoding can begin from. Any other value counts as no keyframe
```

**Response `200`**

```json
{ "ok": true, "nextSeq": 1 }
```

`nextSeq` is `seq` + 1. A chunk whose number is below the current `nextSeq` answers `200` with `"duplicate": true` and that `nextSeq`, and is not stored. A skipped number that arrives late therefore stays in `gaps`.

A video not opened gets `404`, one no longer kept `410`, and an ended one `409`.

These three errors carry a `reason`:

| Status | `reason` | When | Ends the video |
|---|---|---|---|
| `413` | `chunk-too-large` | The chunk is over 8 MB | No |
| `413` | `size-limit` | The chunk would take the flow's video past 100 MB | Yes |
| `507` | `storage-full` | The relay could not make room for the chunk | Yes |

### `POST /api/v1/runs/:id/flows/:idx/video/end`

End the video. Only the first ending is recorded, so sending it again changes nothing.

**Auth:** cookie or PAT (`builds:write`) · **Role:** Admin, Developer or QA

```
Body (JSON):
  lastSeq  integer  required  (-1 to 10000) The last chunk sent, or -1 when none was
  reason   string   required  done | cancelled | size-limit | storage-full | runner-lost | truncated
```

**Response `200`**

```json
{ "ok": true }
```

A flow with no open video gets `404` `No video for this flow`. Any other `reason` gets `400` `Unknown end reason`. A body over 16 KB gets `413`.

### `GET /api/v1/runs/:id/flows/:idx/video/index`

Return the video's chunk list.

**Auth:** cookie or PAT (`view`)

**Response `200`**

```json
{
  "meta": { "formatVersion": 1, "codec": "h264", "platform": "ios", "clockBase": 1765013400000, "flowStartMs": 1500 },
  "bytes": 2483201,
  "ended": true,
  "endReason": "done",
  "evicted": false,
  "chunks": [{ "seq": 0, "offset": 0, "length": 412300, "startMs": 0, "keyframe": true }],
  "gaps": []
}
```

`meta` is the object the runner sent to `open`. `clockBase` in it is epoch milliseconds, and `startMs` and `flowStartMs` are milliseconds on the video's clock. `endReason` is `null` while the video has not ended. `gaps` lists the chunk numbers that were skipped. A skipped chunk sent later is not stored, so its number stays in `gaps`.

With no `end`, a video is `ended` once its run finished more than 120 seconds ago (`endReason: "truncated"`), or once the relay closed the run because its runner disconnected (`runner-lost`).

### `GET /api/v1/runs/:id/flows/:idx/video`

Return the video file.

**Auth:** cookie or PAT (`view`)

**Response `200`**: an `application/octet-stream` body, with `Content-Disposition: attachment` and `Accept-Ranges: bytes`

A `Range` header gets part of the file (`206`). A malformed range, or one outside the file, gets `416` with no body and a `Content-Range: bytes */<size>` header. A video still being recorded is `Cache-Control: no-store`. An ended one is `private, max-age=3600`, with an `ETag`. A video no longer kept gets `410`.

## Agents

### `GET /api/v1/agents`

Return the names of agents that have resource samples on record, sorted by name.

**Auth:** cookie

**Response `200`**

```json
["mac-mini-lab", "mac-mini-office"]
```

Samples are kept for 30 days, so an agent that is not connected now can still appear.

### `GET /api/v1/agents/:name/resources`

Return CPU and RAM time-series data for a specific agent.

**Auth:** cookie

```
Query:
  range  1h|6h|24h|7d  optional (default: 1h)
```

**Response `200`**

```json
[
  { "cpu_percent": 44.2, "mem_percent": 61.0, "recorded_at": "2026-12-06T09:30:00.000Z" }
]
```

Samples are in time order, oldest first. Each is the average of the agent's reports over one minute. They are retained for 30 days. A `range` that is not one of the four values counts as `1h`.

## Device settings {#device-settings}

Settings for the QA Session device list. They are stored on the relay, and the devices on the Mac don't change. A device is named by `agent` and `deviceId`: `agent` is the device's `agentKey` in the device list (the dashboard's `agents:listed` message, which the MCP server's `list_devices` returns), and `deviceId` is the device's `id` (the UDID on iOS, `avd:<AVD name>` on Android). See [Organize the device list](/testing/qa-session#organize-devices).

### `PUT /api/v1/device-prefs`

Hide a device from every teammate's device list in the dashboard, or give it a name.

**Auth:** cookie · **Role:** Admin

```
Body (JSON):
  agent        string          required  (1 to 200 characters)
  deviceId     string          required  (1 to 200 characters)
  hidden       boolean         optional  Keeps the current value when left out
  displayName  string | null   optional  (at most 100 characters, after trimming) Keeps the current value when left out. An empty string or null goes back to the device's own name
```

**Response `200`**

```json
{ "ok": true, "hidden": true, "displayName": "Release phone" }
```

`displayName` is `null` when no custom name is set. Returns `400` when `displayName` is longer than 100 characters after trimming, or is neither a string nor `null`. When a device ends up neither hidden nor renamed, its stored settings are deleted. A hidden device stays in the device list data with `hidden: true`, so MCP clients and automated runs can keep using it.

### `PUT /api/v1/device-favourites`

Add a device to your favourites. Each person has their own.

**Auth:** cookie or PAT (`view`)

```
Body (JSON):
  agent     string  required  (1 to 200 characters)
  deviceId  string  required  (1 to 200 characters)
```

**Response `200`**

```json
{ "ok": true }
```

Calling it again for a device that is already a favourite returns `200`.

### `DELETE /api/v1/device-favourites`

Remove a device from your favourites.

**Auth:** cookie or PAT (`view`)

The body and the response are the same as for `PUT`. Removing a device that is not a favourite returns `200`.

## Sessions

Find a `sessionId` in the MCP server's `list_devices` result. Any signed-in member can call all three endpoints for any session. They share these errors:

| Status | When |
|---|---|
| `404` | The session does not exist (`Session not found`) |
| `409` | The device is shut down (`Device is not booted`) |
| `502` | The agent is offline (`Agent offline`), or the agent returned an error, with its message. `reach` answers `200` instead in one case, described under it |
| `504` | The agent did not answer in time. The timeout is under each endpoint |

### `GET /api/v1/sessions/:sessionId/screenshot`

Return the session device's current screen as an image.

**Auth:** cookie or PAT (`view`)

```
Query:
  format  png|jpeg  optional (default: png). Any other value counts as png
```

**Response `200`**: an `image/png` or `image/jpeg` body

The timeout is 10 seconds.

### `GET /api/v1/sessions/:sessionId/ui-tree`

Return the UI elements on the session device's current screen.

**Auth:** cookie or PAT (`view`)

**Response `200`**

```json
{
  "elements": [
    {
      "role": "button",
      "label": "Sign in",
      "identifier": "login_button",
      "frame": { "x": 0.1, "y": 0.8, "width": 0.8, "height": 0.06 },
      "enabled": true
    }
  ],
  "interfaceTurn": 90,
  "aspect": 0.46
}
```

The timeout is 15 seconds.

Every element has `role`, `label`, `frame` and `enabled`. The iOS agent always reports `enabled: true`, because the tree it reads does not say whether an element is enabled. `identifier`, `placeholder` (a text field's placeholder, iOS only), `rawRole` (the platform's own class name), `secure`, `focused`, `checked`, `selected` and `rowLabel` are left out when they do not apply.

`frame` is a 0–1 fraction of the screen size, measured on the screen as the app draws it.

`interfaceTurn` is how many degrees clockwise the device's portrait screen has to turn for the app's interface to stand upright: `0`, `90`, `180` or `270`. It is present only when the agent can read the app's orientation, which today is iOS only. When it is left out, there is no information about the turn.

`aspect` is the height divided by the width, in pixels, of the area the `frame` fractions are measured in: about `2.2` for a phone held upright and `0.46` for one turned sideways. Multiply a frame's height by it to compare its height with its width. It is left out by agents from before this field.

Text fields (`role: "input"`) carry `secure`: `true` for a field that hides what is typed, such as a password, and `false` otherwise. Any other element that reports hiding its text has `secure: true` too. A text field without `secure` means the agent could not tell, so treat it as a password field. The field that is taking typing now has `focused: true`.

A switch or checkbox has `checked`: `true` when it is on and `false` when it is off. An element without `checked` has no known state: it does not turn on and off, or the agent could not read it. Agents up to 0.37 leave `checked` out for a switch that is off too. A selected tab, segment or row has `selected: true`, which is left out otherwise.

On Android, a switch or checkbox with an empty `label` can have `rowLabel`, the title of the row it belongs to. `turnOn`, `turnOff` and `assertVisible` with `checked` find the control by it. No other step does.

### `POST /api/v1/sessions/:sessionId/reach`

For elements read from `ui-tree`, check whether a touch reaches each one, and get the point to tap. Flows tap the point it returns instead of the element's center, which a tab bar, a floating button or a scrim can cover.

**Auth:** cookie or PAT (`view`)

```
Body (JSON):
  targets  array  required  (1 to 64 targets, body at most 64 KB) Elements as ui-tree returned them: [{ role, label, frame, identifier?, rawRole? }]
```

```json
{ "targets": [{ "role": "cell", "label": "Row 13", "frame": { "x": 0, "y": 0.86, "width": 1, "height": 0.06 } }] }
```

**Response `200`**

```json
{ "results": [{ "state": "reachable", "point": [0.1, 0.9], "atCentre": false, "frame": { "x": 0, "y": 0.86, "width": 1, "height": 0.03 } }] }
```

One result per target, in order:

| `state` | Meaning |
|---|---|
| `reachable` | A touch at `point` reaches the element. `atCentre` says whether `point` is the element's center. `frame` is the element as the agent judged it, clipped to the screen. |
| `occluded` | Something that takes touches covers all of it. On Android `by` names it. iOS leaves `by` out. |
| `offscreen` | The element is not on the screen. |
| `missing` | No element on the screen matches it closely enough, or two match equally well. `candidates` is how many elements on the screen have its `identifier`, or its `label` when it has none. Read the tree again. |
| `unknown` | The device cannot judge. `reason` says why. |

`point` and `frame` are 0–1 fractions, in different spaces on iOS:

- **Android:** both are in the same space as `ui-tree` frames, the screen as Android draws it.
- **iOS:** `point` is in the space a touch is sent in, the device's portrait screen. `frame` is in the same space as `ui-tree` frames, the app's interface as drawn. When `interfaceTurn` is not `0`, the two are in different spaces, so send `point` as it is and do not compare it with `frame`.

The timeout is 15 seconds plus 0.3 seconds per target. A malformed body or a `targets` list that is empty gets `400`, and a body over 64 KB gets `413`. When the session's agent is an older version without this endpoint, the answer is `200` with every target `unknown` instead of `502`, even when that agent is offline. When an agent answers for a different number of elements, every target is `unknown`.

## Flow Capture

The dashboard uses these endpoints to save what you tested as a flow ([Flow Capture](/testing/flow-capture)). They are for the dashboard and may change between releases. The captured steps include what was typed, so only the user whose steps they are gets an answer. Anyone else gets `404`.

### `POST /api/v1/sessions/:sessionId/capture/snapshot`

Take a snapshot of the steps captured so far, and return it. Capturing goes on beside it. Calling it again takes a new snapshot that replaces the last one.

**Auth:** cookie

**Response `200`**

```json
{ "id": "9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d", "takenAt": 1765013400000, "entries": [], "thinned": false, "thumbnails": [] }
```

`takenAt` is epoch milliseconds. `entries` holds the steps, in a shape the dashboard reads. `thumbnails` lists the `requestId` of each step that has a picture. `thumbnailRefusals` is added when a step has no picture for a reason the person can act on: an object from `requestId` to `keyboard` or `typed`, as defined under [`PUT .../capture/thumbnails/:requestId`](#put-api-v1-sessions-sessionid-capture-thumbnails-requestid). A relay from before this field leaves it out.

The relay waits up to 1 second for field reads still in progress before it takes the snapshot. A session with no steps captured for you gets `404`.

### `GET /api/v1/sessions/:sessionId/capture/snapshot`

Return the last snapshot, in the same shape as `POST`.

**Auth:** cookie

Returns `404` when there is none.

### `DELETE /api/v1/sessions/:sessionId/capture/snapshot`

Discard the snapshot.

**Auth:** cookie

**Response `200`**

```json
{ "ok": true }
```

Returns `404` when there is none.

### `PUT /api/v1/sessions/:sessionId/capture/thumbnails/:requestId`

Keep a picture of the screen as an input began, for an input already captured. The dashboard sends it once, after the input.

**Auth:** cookie

The body is a JPEG of at most 16 KB.

**Response `201`**

```json
{ "kept": true }
```

When the picture is not kept, the response is `200` with `{ "kept": false, "reason": … }`:

- `exists`: the input already has a picture.
- `keyboard`: the agent's reads of the on-screen keyboard around the touch do not show that the touch was off the keyboard, including when there is no read at all. The picture could show what was being typed. A character key that follows another character key within 10 seconds is refused as `keyboard` too, and this case is not listed in the snapshot's `thumbnailRefusals`.
- `typed`: the input began within 2 seconds after typing (a character key, typed text, or a touch on the on-screen keyboard), unless the field reads taken during that typing all say the field is not a password field.
- `full`: the relay has no room left for pictures. Over a capture's own limit, its oldest pictures are dropped first.

Other errors: `404` when no steps are captured for you on this session, `409` when no captured input has that `requestId` yet or a keyboard or field read it waits on is still out (send it again shortly), `413` for a body over 16 KB, and `415` for one that is not a JPEG.

### `GET /api/v1/sessions/:sessionId/capture/snapshot/thumbnails/:requestId`

Return the picture of a step in the snapshot.

**Auth:** cookie

**Response `200`**: an `image/jpeg` body, with `Cache-Control: private, no-store`

Returns `404` when there is no snapshot, the step is not in it, or the step has no picture. The snapshot's `thumbnails` lists the steps that had one when it was taken, and its `thumbnailRefusals` says why a step has none. A listed picture can still be dropped later, when the capture goes over its own limit for pictures, and then gets `404`.

### `PUT /api/v1/sessions/:sessionId/capture/pause`

Pause capturing. The dashboard uses it while it replays the captured steps on the device, so the replay is not captured as the person's input.

**Auth:** cookie

**Response `200`**

```json
{ "ok": true, "ttlMs": 30000 }
```

The pause lifts on its own after `ttlMs` milliseconds (30 seconds), and calling it again extends it. Returns `404` when no steps are captured. A `404` during a replay means the capture has already ended, so stop the replay.

### `DELETE /api/v1/sessions/:sessionId/capture/pause`

Resume capturing now.

**Auth:** cookie

**Response `200`**

```json
{ "ok": true }
```

Returns `404` when you have no pause on this session.

## Relay

### `GET /api/v1/relay/host`

Return the relay address details the dashboard uses to build addresses for teammates.

**Auth:** cookie

**Response `200`**

```json
{
  "lanHost": null,
  "port": 4000,
  "publicBaseUrl": null,
  "agentRelayUrl": null,
  "publicUrlWarning": "container-without-public-url",
  "agentUrlWarning": "container-without-relay-url"
}
```

`lanHost`, `publicBaseUrl` and `agentRelayUrl` are `null` when they cannot be determined. `publicBaseUrl` and `agentRelayUrl` are also `null` when the configured address is one a teammate cannot open, such as `localhost`, `127.0.0.1`, `::1` or `0.0.0.0`. `lanHost` is always `null` when the relay runs in a container.

`publicUrlWarning` is included only when the relay runs in a container without a public URL for teammate links, or with one teammates cannot open. `agentUrlWarning` is included only when it runs in a container without `TAPFLOW_RELAY_URL` (`relay.url`) for agents, or with a loopback address there.

## Logs

### `GET /api/v1/logs`

Return the latest lines of the relay's in-memory log: 100 by default, up to the 500 lines it keeps.

**Auth:** relay host only

```
Query:
  lines  integer  optional (1 to 500, default: 100). A non-number means 100, and a value out of range is clamped to the nearest end
```

**Response `200`**

```json
[
  "[2026-12-06T09:30:00.000Z] ..."
]
```

Each line starts with its time in ISO 8601.

**Response `403`**

```json
{ "error": "Logs are only available on the relay host. Run `tapflow logs` there." }
```

Another machine, a tunnel, or a remote client behind a trusted proxy gets `403`, signed in or not. To read the logs from elsewhere, look at the relay host's own output (terminal, `journalctl`, `docker compose logs`).

## Related {#related}

- [Upload from CI](/operate/ci-distribution): uploading builds from CI with an API-type token
- [Team, roles & tokens](/operate/team-and-roles): roles, what each can do in the dashboard, and creating tokens
- [CLI Reference](/reference/cli): every `tapflow` command and option
