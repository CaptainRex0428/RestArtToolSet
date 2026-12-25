# Package requirements and categories

Each plugin can ship a UTF-8 `requirements.json` in its root. The checker verifies plugin ID and version against the declaration. Manager compares the installed cache with the supported Git marketplace. The six packages with MCP services also carry a matching standalone JavaScript checker. A declaration grants no permission to install software, open links, start arbitrary executables or modify settings. Do not put credentials, commands, URLs or absolute paths in it.

## Schema 1

The following example is fictional and declares a plain data file. Its digest identifies the UTF-8 bytes of the word `expected` without a line break.

```json
{
  "schema": 1,
  "plugin": "example",
  "version": "1.0.0",
  "category": "基础能力",
  "requirements": [
    {"id":"node","kind":"runtime","minVersion":"22.13.0","when":["startup"]},
    {"id":"sample-data","kind":"file","version":"1.0.0","path":"fixture/data.txt","sha256":"cea23dd4b87e8b00d19fb9ccaaef93e97353c7353e2070f3baf05aeb3995dff4","when":["review"]}
  ]
}
```

- Maximum declaration size is 64 KiB. Only the fields above are supported. The category is optional. A plugin has 1–32 distinct requirement IDs. IDs start with a lowercase letter, with up to 47 more lowercase letters, digits or hyphens. Each `when` list has 1–32 distinct operation names of the same form, using underscores instead of hyphens.
- Runtime IDs are restricted to `node` and `git`. Minimum versions are inclusive. Use three numeric components, each with up to six digits and no leading zeros. Compare the components numerically. Unrecognized runtime output is unknown. A lower detected version is outdated. Node uses the running process. Git uses a fixed version probe against a trusted PATH executable. The Hub workflow requires [Git 2.29](https://git-scm.com/docs/git-init/2.29.0) for explicit object format selection.
- A file ID cannot reuse a runtime ID. Its version labels a pinned SHA-256 digest in lowercase hexadecimal. A match confirms the bytes, without running the file. Paths are relative to TOOLS_ROOT, at most 240 characters, with forward slashes. Components start with ASCII letters or digits and allow letters, digits, periods, underscores, plus and hyphen. No trailing periods, reserved device names, parent segments or links. Resolve the root only from the environment or the local bindings file. An unbound root is distinct from a missing file.
- For existing check types, a new package supplies the declaration and selects its category. Add the reviewed version and its launcher to the supported marketplace list before enabling checks in Manager. For in-operation reminders, the package must call its checker with the operation name before side effects. The sample checker uses `preflight(plugin,version,op)` for startup and matching requirements, and `requirementsStatus(plugin,version)` for a requested full check. The host must already be able to launch the package. New detection types require a reviewed implementation.
- `plugins/turing-sync/catalog.json` is the classification source for the eight scenario names. Each item has an ID, name, icon, description and status. The classification table in the root README is a checked projection of the catalog. Item statuses are `entry`, `planned`, `pending` (listed package with a direction awaiting content), and `available`. Only the marketplace manifest determines which plugins can be installed. For a direction use its explicit `pluginId`. Base packages use the exact item ID. Never infer that a planned package exists. Preserve distinct installed packages, group unknown categories separately, and do not infer a tool from a category. The catalog ships in Sync and the full marketplace snapshot. Keeper has no runtime dependency on Sync.
