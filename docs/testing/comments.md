---
title: Comments
description: "Leave notes and images on a build from a QA Session. Comments collect in a flat list by day, and each one has a link you can copy and pass on."
---

# Comments

A comment is a note on a build. You can write down what you found while testing, and attach a screenshot if you like. Every teammate who opens the build can read and write comments, whatever their role.

## How to use {#how-to-use}

1. In a [QA Session](/testing/qa-session), open the **Comments** tab in the panel on the right of the page. It is the tab that shows first.
2. Write in the **Leave a comment…** box.
3. To add an image, press **Attach image** and choose a file. A comment holds one image, and choosing another replaces it.
4. Press **Post comment**.

Comments form one flat list with no replies, oldest first, grouped under **Today**, **Yesterday** and earlier dates. Each shows its author and time, and clicking an attached image opens it in a new tab.

### Share a link to a comment {#comment-links}

Hover over a comment and press its link button (**Copy link to comment**) to copy an address that goes straight to it. **Link copied** appears. The address ends in `#comment-<number>`. Whoever opens it is scrolled to that comment, which is highlighted for a moment.

## Platform support {#platform-support}

Comments belong to the build, not the device, so they work the same for iOS and Android builds.

## Limits {#limits}

- Attached images must be PNG, JPG or WebP, up to 5 MB. Another format shows **Only png, jpg, webp allowed**, and a larger file shows **Max 5MB**.
- You cannot edit or delete a comment in the dashboard. A comment's author or an Admin can delete it through the [REST API](/reference/api#delete-api-v1-comments-id).
- Copying a comment link works only when the dashboard is open over HTTPS or at a loopback address such as `localhost`. Over HTTP at another address, the browser blocks the clipboard write and **Could not copy link** appears.

## Setup (operator) {#setup-operator}

CI can leave the branch or commit as a comment when it uploads a build. See [Add commit details as a comment](/operate/ci-distribution#_3-post-build-metadata-optional) in Build Distribution. `TAPFLOW_MAX_COMMENT_BYTES` sets the relay's attachment limit for comments posted through the REST API, such as from CI. The dashboard refuses files over 5 MB whatever the setting.

## Troubleshooting {#troubleshooting}

- **Could not post the comment:** followed by a reason means the relay refused the comment, and the reason says why. **Could not post the comment. Try again.** means the post did not get through or the relay could not save it, so post it again. Either way, what you wrote stays in the box.
- **Couldn't load comments.** means the list could not be fetched. Reload the page.
- **Could not copy link** appears. If the dashboard is open over `http://` at an address other than a loopback address such as `localhost`, ask your operator to set up HTTPS.

## Related {#related}

- [Screenshots & recordings](/testing/screenshots-and-recordings): capturing the screen to attach to a comment
- [App Center](/testing/app-center#review-status): changing a build's review status once it is checked
- [Build Distribution](/operate/ci-distribution#_3-post-build-metadata-optional): leaving comments from CI
