---
'@tapflowio/relay': patch
---

When a session ends while keyboard focus is on the breadcrumb's build or Mac entry, moving focus to the Mac list no longer depends on when the tooltip library re-renders.

<!-- changelog: internal — focus already moves with the tooltip version we ship; this keeps it so when that is updated -->
