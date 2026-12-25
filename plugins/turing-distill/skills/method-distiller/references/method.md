# Write a reusable method

Choose only approved files. For a reusable method call distill_preview with projectId, root, action=record, a stable lowercase id, paths and record. Supply record.type=method, title, ordered steps, variants and limits. Each variant needs name, source or implementation, test, result and boundary. A source is an inspected relative path. Include original attribution and applicable rights in the method where relevant.

Use [the comparison protocol](compare.md) for multiple implementations. Keep a method specific enough for a different authorized project to reproduce. A project design decision alone belongs in Keeper.

Show the source lines and all proposed changes. Only after approval call distill_apply with the identical fields, previewId, expiresAt and confirm=true. Never send the result to a knowledge base automatically.
