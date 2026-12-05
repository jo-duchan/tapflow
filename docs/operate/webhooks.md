---
title: Review webhooks
description: "Have tapflow POST to your URL when a teammate marks a build Done or Rejected in the dashboard: when it sends, registering an endpoint in tapflow.config.json or the REST API, the payload, verifying the signature, and which addresses it reaches."
---

# Review webhooks {#webhooks}

tapflow can send a POST to a URL you register when a teammate marks a build **Done** or **Rejected** in the dashboard. Your endpoint can use it to post a Slack message or start the next step of a release, so nobody has to pass the team's verdict on by hand. The request carries the build's ID, platform, app version and new status, and no app file or screen.

## When it sends {#when-it-fires}

<a id="how-it-works"></a>

A webhook goes out only when someone changes a build's [review status](/testing/app-center#review-status) to **Done** or **Rejected** from the build's row in App Center.

- A status sent with the [upload](/operate/ci-distribution#_2-upload-the-build) sends nothing, even **Done** or **Rejected**. A token cannot change the status afterwards, so CI cannot trigger a webhook by itself.
- Setting the status it already has, or changing it to **Backlog** or **In Progress**, sends nothing.

For each change that qualifies, the relay makes one attempt to POST to each enabled endpoint, whichever way it was registered, and does not retry. If the connection fails, the receiver responds with an error, or no response arrives within 5 seconds, the relay logs a warning and that event is not sent again. The status change itself still succeeds.

## Register an endpoint {#register-an-endpoint}

Register endpoints in `tapflow.config.json`, or add them at runtime with the REST API. There is no screen for webhooks in the dashboard.

Give the final URL the relay can reach directly. The relay does not follow redirects, and it does not send to `localhost`: for a receiver on the relay host itself, use the host's LAN address ([below](#security)).

### In tapflow.config.json {#declare-in-config-json-recommended}

Use this when you keep the relay's settings in files. Add entries to the `webhooks` array in the relay host's `tapflow.config.json`:

```json
{
  "webhooks": [
    { "url": "https://ci.internal/hooks/tapflow", "secretEnv": "TAPFLOW_WEBHOOK_SECRET_CI" }
  ]
}
```

| Key | Description |
|---|---|
| `url` | The address that receives the POST (required). |
| `secretEnv` | The name of the environment variable that holds the signing secret. Optional, but set one ([below](#verifying-the-signature)). When the variable has no value, the relay sends that endpoint's webhooks unsigned. |
| `enabled` | `false` stops deliveries to this endpoint. `true` by default. |

Keep the secret out of `tapflow.config.json`: put it in the data directory's `.env` (`~/.tapflow/data/.env` on a default install) or the relay's environment.

```ini
TAPFLOW_WEBHOOK_SECRET_CI=a-long-random-string
```

The relay reads the array when it starts, so restart it after a change. It logs a warning and skips an entry whose `url` it refuses ([below](#security)), or the whole array if the array itself is malformed. Endpoints registered in the file do not appear in the REST API's list, and the API cannot change them.

### With the REST API {#register-via-the-rest-api}

Admins, Developers and QA can register endpoints by sending `POST /api/v1/webhooks` with an API-type token (`view, builds:write`). A Viewer cannot register or list them.

```sh
curl -X POST https://your-relay/api/v1/webhooks \
  -H "Authorization: Bearer $TAPFLOW_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://ci.internal/hooks/tapflow","secret":"a-long-random-string"}'
```

The body takes `url` (required), `secret` and `enabled`. The relay answers `400` to a `url` it refuses ([below](#security)). Here it judges a host name by the name alone, so a name that resolves only to refused addresses is still registered, and nothing is delivered to it. The response includes the endpoint's `id`, which you use to change or delete it. Listing, changing and deleting endpoints are in the [REST API reference](/reference/api#webhooks). The list never returns the secret.

## Payload {#payload}

The body is JSON:

```json
{
  "event": "build.status_changed",
  "build": {
    "id": "42",
    "platform": "ios",
    "appVersion": "1.4.0",
    "status": "Done"
  },
  "changedAt": "2026-07-03T10:00:00.000Z"
}
```

| Field | Description |
|---|---|
| `event` | Always `build.status_changed`. |
| `build.id` | The build's ID, as a string. |
| `build.platform` | `ios` or `android`. |
| `build.appVersion` | The version the build is shown with in App Center, or `null` when it has none. |
| `build.status` | `Done` or `Rejected`. |
| `changedAt` | When the status changed, in ISO 8601. |

The request is sent with `Content-Type: application/json`.

## Verify the signature {#verifying-the-signature}

When the endpoint has a secret, tapflow signs the body with HMAC-SHA256 and sends the signature in the `X-Tapflow-Signature` header, as `sha256=` followed by the hex digest. Without a secret, the header is not sent, and anyone who learns the URL can send your receiver a request that looks like tapflow's.

To check a request, sign the raw body with the same secret and compare:

```js
import crypto from 'crypto'

function isFromTapflow(rawBody, signature, secret) {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(signature ?? '')
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
```

Sign the raw request body, as it arrived. Parsing the JSON and serialising it again can change whitespace or escaping, and then the signature does not match. The signature shows the body came from tapflow unchanged, not that the request is new: a captured request can be sent again. If that matters, drop repeats by `build.id` and `changedAt`.

## Where webhooks can go {#security}

The relay sends webhooks to `http://` and `https://` URLs on your LAN or the internet, except the addresses refused below:

- **Refused**: `localhost` and names under it, the loopback ranges (`127.0.0.0/8`, `::1`), `0.0.0.0/8` and `::`, link-local addresses (`169.254.0.0/16`, which includes the cloud metadata address `169.254.169.254`, and `fe80::/10`), the AWS IPv6 metadata address `fd00:ec2::254`, and the IPv4 addresses above written in IPv6 form. A URL with a username or password in it is refused too: use `secret` to authenticate deliveries.
- **Checked at each delivery**: when it registers an endpoint, from the file or the API, the relay judges a host name by the name alone. It looks up the name every time it sends and connects only to an allowed address, so a name that resolves only to refused addresses is registered but gets nothing.
- **Allowed**: private LAN addresses (`10.x`, `172.16.x` to `172.31.x`, `192.168.x`), for a CI server on your network. These include the relay host's own LAN address. Anyone who can manage webhooks can therefore make the relay send requests to an address on your LAN ([Access control boundaries](/reference/security#access-control-boundaries)).

<a id="getting-a-build-in"></a>

## Related {#related}

- [Upload from CI](/operate/ci-distribution): the upload request and a GitHub Actions example
- [App Center](/testing/app-center#review-status): where teammates set the review status
- [REST API](/reference/api#webhooks): listing, changing and deleting endpoints
