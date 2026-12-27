---
"@tapflowio/relay": patch
"@tapflowio/agent-core": patch
"tapflow": patch
---

The relay carries its database module, so it starts after an install with npm 12 or pnpm 10, which block install scripts. Node.js 22.14 or later is now required.
