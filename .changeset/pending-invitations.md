---
'@tapflowio/relay': minor
---

Admins can see and revoke pending invitations. Settings, Team now lists each invitation that has not been used or expired, with the role it grants, who sent it and when it expires, and a Revoke button turns its link off at once. The relay records who sent each new invitation. Demoting an Admin or removing them from the team revokes the pending invitations they sent, so a link never outlives the authority that issued it; another Admin can send a fresh invitation if it is still wanted. Invitations sent before this change have no recorded sender, so they stay pending until they expire, but any Admin can now see and revoke them.
