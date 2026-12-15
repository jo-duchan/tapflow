---
'@tapflowio/relay': patch
---

An upload the client abandons leaves nothing on the relay's disk. A build, recording, comment image, team logo or avatar upload that closed before its body ended (the dashboard's Cancel, a closed tab, a stopped CI job) left the part sent so far in the data directory and its file open; a form that ended without its closing boundary left the whole file with nothing naming it. Both are now removed.
