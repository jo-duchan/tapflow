---
"tapflow": patch
---

The rathole server configuration uploaded with `tunnel.ssh` binds `0.0.0.0` (`[::]` for a bracketed IPv6 host, or a hostname that resolves only to IPv6 where tapflow runs) on the port in `tunnel.serverAddr` instead of `serverAddr` itself, so the server starts on a VPS behind 1:1 NAT (AWS EC2, GCP) (#1325). The port is read from `host:port`, `a.b.c.d:port` or `[ipv6]:port`; a `serverAddr` without one fails before anything is uploaded to the VPS.
