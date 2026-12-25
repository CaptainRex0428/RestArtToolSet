# Trace indirect references

Use distill_inspect with projectId, root and exact paths. Start at the caller. Follow the returned links by from and to. Record via for each hop. Start a second chain for each trigger. Collapse cycles only in the display and keep their directed edges in the evidence.

For plugins distinguish the manifest, hook matcher or MCP entry, script and indirect data. For skills trace SKILL.md through its own references and scripts. Resolve a Markdown link from its referring file. A plugin-root placeholder resolves relative to the plugin. An unsupported expression stays unresolved.

Use [the missing-edge checks](missing.md) when part of the chain is absent. Deliver the chain and the first uncertain hop. Do not execute a discovered command.
