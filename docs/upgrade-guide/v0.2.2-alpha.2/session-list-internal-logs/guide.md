---
kind: upgrade-guide
description: "Session lists omit internal logs that have neither a working directory nor a live Agent."
---

# Internal logs in Session lists

English | [中文](guide.zh.md)

## Change

`session.list` and `api-session/added` omit attached Sessions with neither a working directory nor a live Agent. Connection tests therefore keep their audit logs without creating a temporary conversation folder. Sessions with a working directory or live Agent remain listed. Audit records are available through SessionQuery and persistence readers.

## Migration

1. Integrations that enumerate internal audit logs should use [SessionQuery](../../../../packages/session-query/session-query/README.md) rather than the conversation list. Ordinary WebUI users need no configuration changes.
2. Verify that a connection test leaves the sidebar unchanged and that ordinary conversations remain accessible.
