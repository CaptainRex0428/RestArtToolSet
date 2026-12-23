# RestArtToolSet engineering notes

- This directory is the marketplace root. Keep the two packages independently installable. Each package must run from its installed cache without importing files outside its own directory.
- Use Node.js 22.13 or newer with built-in modules. Run `node --test` from the root. Check that both paths in `.agents/plugins/marketplace.json` resolve to the matching plugin manifests, Skill files and MCP entry points.
- Test with isolated local state and temporary projects. Do not touch real project notes, personal settings, the everyday Codex home or remote services during tests. Native installation checks require a separate temporary `CODEX_HOME` and an unrelated working directory.
- Keeper handles local project evidence and explicit record approval. Its prompt hook stays read-only. Sync handles local asset metadata, preview, explicit application and one-step index rollback. Neither plugin publishes, installs dependencies, edits source assets, or needs an external service.
- Keep approvals bound to their exact preview and scope. Check isolation, stale previews, retries and failure paths after any state-format change. Never commit private data, caches, generated indexes or machine-specific paths.
- Keep deployment and repository publication separate from development and tests. Do not register or install plugins in a user's working profile without explicit authorization.
