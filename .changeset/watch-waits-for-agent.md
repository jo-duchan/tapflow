---
'@tapflowio/relay': patch
---

The dashboard's watch page, opened before the AI agent connects, now starts watching once the agent does. It used to say the device was not being driven by an AI agent and stay that way until reloaded. It now says no AI agent is driving the device yet, checks every 3 seconds, and starts watching within about 3 seconds of the agent connecting.
