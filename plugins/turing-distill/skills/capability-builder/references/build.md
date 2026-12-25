# Prepare an inactive candidate

Use distill_preview with projectId, root, action=candidate, id, paths, citations and candidate. Choose kind=skill for a reusable method or kind=agent for a separate responsibility. Provide a discriminating description and a concrete body. Use a lowercase hyphenated id. Candidate text must stand alone. Keep credentials, machine paths, raw chat and project-specific decisions out.

Review [the candidate checklist](test.md). The preview writes nothing. After explicit approval repeat the input with previewId, expiresAt and confirm=true in distill_apply. The artifact remains in the project's private local store outside the repository. Publishing, installing, assigning or adapting it are separate requests.

Only for an explicit contribution request, look up the exact id, version and sha256 in distill_search. Resolve the authorized rootIndex. For sync_contribution_preview supply projectId, destination and review with scope, tests and candidate containing id, version, sha256 and rootIndex. Omit ids. Identify any user-provided test statements as such. When using turing_contribution_preview also supply root, and allRoots=true only for an explicitly authorized multi-root review. Review the proposed diff without submitting anything.
