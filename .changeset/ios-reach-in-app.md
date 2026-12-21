---
"@tapflowio/ios-agent": patch
---

On iOS, where a tap meant for an element would land is now answered from inside the app for most elements, in 13–283 ms where the XCUITest runner took 1–17 s, so a flow step or an MCP tap on a screen whose tree the app answers starts no runner. The answer is the runner's where the app gives it; an element the app cannot judge exactly as the runner would (covered at every point it tries, under the soft keyboard, a scroll bar) is still asked of the runner, as is every element on a screen whose tree the runner reads.
