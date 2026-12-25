# Recover or record a fix

Search first with distill_search using projectId, root and query. Narrow to the error code or a stable fragment. Use history=true for older versions. Recheck the cited code before treating a previously successful fix as current.

For a new entry call distill_preview with action=record, stable id, projectId, root, paths, citations and record. Use type=experience and title plus every field in [the incident form](form.md). Show the Markdown, citations and paths.

Only after approval repeat the fields with previewId, expiresAt and confirm=true in distill_apply. No additional Keeper, knowledge or remote write follows.

For an explicit later request to put a specific current record into the user's knowledge base, show its id and version from distill_search. Resolve ambiguity first. Call turing_knowledge_preview with the exact projectId and root, knowledgeRequested=true, recordRef containing only id, version and sha256 from the selected result, and the requested knowledgeId, version, title, summary, section, scenario and assetType. Do not supply body or source, substitute a similar record or grant access. Check the reference, content and audience with the user before any keeper_knowledge_apply. If the record, evidence or permissions changed, stop and review again. Sync and public release require separate explicit authorization.
