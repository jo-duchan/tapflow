---
"@tapflowio/ios-agent": patch
---

The iOS UI tree is read whole when a label spans several lines. The parser stopped at the first line without an element address, which is how a multi-line label's continuation is printed, so every element after it was missing. Element entries now end at the last `Path to element:` section, continuation lines join the element they belong to, and the label keeps its line breaks.
