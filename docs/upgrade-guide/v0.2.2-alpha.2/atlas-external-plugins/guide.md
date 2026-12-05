---
kind: upgrade-guide
description: "Four community plugins move from the Atlas application package to per-profile installation."
---

# Atlas community plugins move to the plugin profile

English | [中文](guide.zh.md)

## Change

Atlas previously supplied Answer me with HTML, huashu-design, huashu-nuwa and dsh-context with the application. New profiles install these plugins on demand. Existing profiles retain their selection and configuration. A selected plugin whose files came from the old application appears as missing until it is installed in the profile.

## Migration

1. Open **Agent and tools → Tools and plugins → Add plugin → Install existing plugin**. Enter the source listed for each plugin you use.

   | Plugin | Install source |
   | --- | --- |
   | Answer me with HTML | `github:QingYunA/answer-me-with-html` |
   | huashu-design | `github:alchaincyf/huashu-design` |
   | huashu-nuwa | `github:alchaincyf/nuwa-skill` |
   | dsh-context | `dsh-context` |

2. Confirm the installation. A previously enabled plugin resumes using its saved selection. For a first installation, choose whether to enable it. Verify the state in **Installed**. To get a later update, check from the card and confirm the proposed version or Git revision.
