---
title: App Center
description: "The dashboard's list of builds: find a build and start a QA Session, upload and edit builds, merge and split apps, set review status, and schedule deletion."
---

<a id="uploading-builds"></a>

# App Center

App Center is the dashboard page that lists your team's builds, grouped by app and version. It is the first page you see after signing in, and where you start a [QA Session](/testing/qa-session) on a build. Teammates with the QA, Developer or Admin role also upload and edit builds, set their review status, arrange apps and remove builds they no longer need. A Viewer can find and test builds but cannot change builds or apps.

::: aside
tapflow's App Center is unrelated to Microsoft App Center.
:::

## How to use {#how-to-use}

1. Pick an app in the **Apps** list on the left. The first app is selected when the page opens, so check it when there are several.
2. Open the release you want. Builds of an app are grouped into releases by version name, and only the newest release starts open. Builds whose version could not be read are under **Unversioned**.
3. Click **Start QA** on the build's row. The [QA Session](/testing/qa-session) for that build opens.

Each build row shows the build number, label, platform, review status, uploader and upload date. An **Edited** badge marks a build whose [version or build number was changed](#edit-a-build). A countdown badge marks a build [scheduled for deletion](#schedule-deletion).

### Find a build {#find-a-build}

To find a build by name, type part of its version or label into **Search version or label…**. Build numbers are not searched. To see only builds with one review status, pick it in the status filter, which starts at **All statuses**. When nothing matches, the list shows **No matching builds**.

The list shows each app's 100 most recently uploaded builds. Search and the status filter look through all of the app's builds, so use them to find an older one.

## Upload a build {#upload-a-build}

<a id="dashboard-upload"></a>

Which app the build joins depends on its bundle ID and on the app selected in the **Apps** list ([Which app a build joins](#which-app)).

1. Click **Upload build** at the top right.
2. Choose the build file, or drag it onto the **File** area.
   - iOS: a simulator build. Zip the `.app` folder [built from the command line](https://developer.apple.com/library/archive/technotes/tn2339/_index.html) into a `.app.zip`, or upload a cloud build's `.tar.gz` or `.tgz` (from EAS, for example) as it is.
   - Android: an `.apk`.
3. Optionally, set **Status (optional)** and **Label (optional)**. The status is the build's [review status](#review-status). The default, **None**, leaves it unset. The label is a note shown on the row and matched by search, such as a branch name or `staging, feature X`.
4. Optionally, open **Override version** to show a version or build number other than the file's. A field left empty keeps the file's value.
5. Click **Upload**. The dialog closes, and an **Uploading build…** notice stays while the file is sent. When the upload finishes, the notice reads **Build uploaded** and the build appears in the list.

If the upload fails, the notice shows the file name and an error message. Before switching apps, click **Retry** in the notice to choose a file again without reentering the build details.

A build file can be up to 500 MB, unless your operator changed the limit.

::: warning iOS `.ipa` files are not supported
An `.ipa` is built for real devices, and tapflow runs simulators. Upload a `.app.zip`, `.tar.gz` or `.tgz` instead. For other upload errors, see [The relay refused the upload](/troubleshooting/builds#ios-build-upload-errors).
:::

To upload every build from a CI pipeline instead, see [Upload from CI](/operate/ci-distribution).

### Which app a build joins {#which-app}

tapflow matches a build to an app by its bundle ID: the bundle identifier on iOS, the package name on Android. One app can have a different bundle ID on each platform.

- If an app already has the build's bundle ID, the build goes to that app.
- If no app has it yet and the selected app has no bundle ID on the build's platform, the bundle ID is added to the selected app. The selected app then holds one ID per platform, even when the iOS and Android IDs differ.
- Otherwise, tapflow creates a new app for the bundle ID.

If a build lands in the wrong app, [merge or split the apps](#merge-apps).

When the bundle ID cannot be read and an app is selected, an iOS build joins the selected app, and an `.apk` is refused with a message. If the message mentions `tapflow setup android`, pass it to your operator. Without a selected app, which happens when CI uploads without an app or before any app exists, such a build of either platform goes to a separate app that collects builds without a readable bundle ID.

To create an app before its first build, click **Add App** below the **Apps** list and enter its **Name**, **Bundle ID** and **Platform**. **Both** gives the app the same bundle ID on iOS and Android. If the two IDs differ, add the app for one platform, then upload the other platform's build with that app selected.

## Edit a build {#edit-a-build}

To change a build's label, version or build number, choose **Edit build** from the **⋯** menu on its row.

- **Label**: clear the field to remove the label.
- **Version** and **Build number**: the value read from the build file is shown under each field. Clear a field to go back to that value.

The new values change only how App Center shows and groups the build. The app installed on the device is still the uploaded file, with the file's version. A new version moves the build into that version's release, so you can also use this to give a version to a build under **Unversioned**.

A build with a changed version or build number carries an **Edited** badge. Hover over the badge or focus it with the keyboard to see the file's values.

## Merge and split apps {#merge-apps}

When one product appears as two apps because its iOS and Android bundle IDs differ, merge them into one. When an app was merged by mistake, or a bundle ID belongs to another app, split it out again. Both start from **Settings → Default**.

### Merge

1. On the **Apps** card, click **Arrange apps**. The button appears when there are two or more apps. Each bundle ID row gets a handle and starts to wiggle.
2. Drag the bundle ID row onto the app you want to keep. With the keyboard, press Space on the handle to pick the row up, choose the app with the arrow keys, and press Space to drop it.
3. Click **Merge** in the confirmation.

The bundle ID and that platform's builds move to the app you kept, with the builds' comments, recordings and run records. The app you dropped the row onto keeps its name. If the app you dragged from has nothing left, it is deleted, and its name does not come back if you split the apps later.

CI that uploads with the deleted app's `app_id` keeps working while tapflow can read the build's bundle ID, because the bundle ID finds the app.

### Split

1. Click **Arrange apps** and pick up the bundle ID row to take out. A **New app** area opens under the app it belongs to.
2. Drop the row on **New app**. With the keyboard, pick the row up, press the down arrow to reach **New app**, and press Space.
3. Name the new app in the confirmation and click **Split**. The name field starts with the original name followed by the platform.

The bundle ID and that platform's builds move to the new app, which goes to the top of the list. **New app** does not open for an app with only one row, because the original app must keep its other platform.

CI that uploads with the original app's `app_id` still reaches the new app when its builds carry the bundle ID you moved. If the row you took out held iOS builds without a bundle ID, point CI at the new app's `app_id`, because those builds follow `app_id`.

### Rows that cannot move

Some rows have no handle and do not wiggle. Hover over one or focus it with the keyboard to see why.

- A row of an app that uses the same bundle ID on both platforms. That app is already one app.
- A row of the app that collects builds whose bundle ID could not be read.

While you drag, apps the row cannot go to are dimmed: an app that already has a bundle ID on that platform, and the app that collects builds without a bundle ID. A row with builds but no bundle ID can still go to an app that has one. If tapflow still refuses a move, the confirmation says why.

## Review status {#review-status}

A build's review status tells the team how far the build has been checked. To change it, use the status menu on the build's row.

| Status | Suggested meaning |
|---|---|
| — | No status |
| **Backlog** | Not yet ready |
| **In Progress** | Ready for review |
| **Done** | Stakeholders approved |
| **Rejected** | Issues found, needs fixes |

The meanings are a convention for your team. tapflow itself acts on two of the statuses:

- **Done** turns off the build's **Start QA** button. To test an approved build again, change its status first.
- Changing a status to **Done** or **Rejected** calls any [review webhooks](/operate/webhooks) registered on the relay. A status set at upload does not call them.

## Schedule deletion {#schedule-deletion}

To remove a build you no longer need, choose **Schedule deletion** from the **⋯** menu on its row and confirm. The row then shows a countdown badge, such as **Deletes in 6d**.

When the countdown ends, the build is deleted with its comments, recordings and flow run records. The period is 7 days unless your operator changed it. The countdown badge shows the time actually left, but the confirmation always says 7 days. A build can stay up to a day after the countdown ends. Save any comment you want to keep before then. Recordings expire on their own after 72 hours.

Until the build is deleted, **Cancel scheduled deletion** in the same menu cancels it. Scheduled deletion does not depend on the review status.

## Delete a build now {#delete-a-build-now}

To remove a build right away, choose **Delete build…** from the **⋯** menu on its row and confirm. The build is deleted with its comments, recordings and flow run records, and this cannot be undone.

If the build is in use, for example installed on a device someone is testing or used by a running flow run, the dialog lists what is using it and deletes nothing. You can wait and try again, or choose **Force delete…** and then **Force delete build** to delete it anyway. An install or flow run that is still using the build may then fail. An app already installed on a device keeps running.

## Platform support {#platform-support}

| | iOS | Android |
|---|---|---|
| Upload file | `.app.zip`, `.tar.gz`, `.tgz` (simulator build) | `.apk` |
| Bundle ID | Bundle identifier | Package name |

## Limits {#limits}

- A Viewer's rows show only **Start QA** and the status badge, and **Upload build** and **Add App** show a notice that QA or Developer access is needed. See [Team, roles & tokens](/operate/team-and-roles#team).
- App Center cannot rename or delete an app. Do it from the app's **⋯** menu on the **Apps** card in **Settings → Default** (**Edit**, **Delete**). Deleting an app deletes all of its builds.

## Troubleshooting {#troubleshooting}

- If the relay refuses an upload, see [The relay refused the upload](/troubleshooting/builds#ios-build-upload-errors).
- If an APK appears under **Unversioned** or joins another app, see [Builds & uploads](/troubleshooting/builds). If all it needs is a version, [edit the build](#edit-a-build).

## Related {#related}

- [QA Session](/testing/qa-session): picking a Mac and a device after **Start QA**
- [Upload from CI](/operate/ci-distribution): the upload request and a GitHub Actions example
- [Review webhooks](/operate/webhooks): notifying another system when a build is marked **Done** or **Rejected**
