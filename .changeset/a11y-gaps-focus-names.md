---
'@tapflowio/relay': patch
---

Keyboard focus and control names in the dashboard no longer drop or repeat themselves. Cancelling Delete app in Settings returns focus to that app's menu, and deleting the last app leaves an empty Apps card with a link to App Center instead of removing the card under focus, and the Apps card is now shown even when there are no apps yet, not only after the last app is deleted. Closing the deeplink dialog opened with Cmd+K from the page body, or after its opener left, returns focus to the toolbar's deeplink button. Each token's revoke button and each team member's Remove and Reset pwd buttons are named for that token or member, and a photo avatar no longer repeats the name printed beside it.
