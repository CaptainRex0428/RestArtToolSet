# Development notes

## Sync 0.3.0 · Windows exchange fixture

- Symptom. Node.js 24.13.1 on Windows exited with status 0xC0000409 in the first two-device exchange test.
- Cause. The failure was isolated to the recursive directory copy in the test fixture with non-ASCII directory names. The native cause remains unconfirmed.
- Fix. Simulate the transport by copying individual immutable JSON files between two isolated folders. Re-run the exchange suite and the full suite.
- Scope. This concerns the test harness. The plugin leaves transport to the user's private folder provider.

## Sync 0.4.0 · Git configuration isolation on Windows

- Symptom. Git for Windows rejected the device path supplied as its global configuration file before repository initialization.
- Cause. Node's Windows null device name failed Git's configuration path handling.
- Fix. Set GIT_CONFIG_GLOBAL to a nonexistent file under the fresh temporary bare repository and disable system configuration in the child process. Run the isolated Git suite.
- Scope. Keep the local Git process settings unchanged. The child process explicitly selects SSH or the credential helper for its GitHub profile.

## Sync 0.5.1 · Git preflight and dependency messages

- Symptom. A missing Git executable produced the same failure message as network or authorization problems, sometimes after creating local lock directories.
- Cause. Git subprocess failures were reported only at the operation level.
- Fix. Check a supported executable before entering the Git workflow. Distinguish missing, outdated, uncertain, authentication and network results without returning stderr. Test CLI, MCP and the four Git operations in isolation.
- Scope. The local version check cannot validate credentials. No external check is needed for offline actions. Node itself must start before a JavaScript plugin can issue a reminder.

## Keeper 0.3.2 / Sync 0.5.2 · sidebar authority and standalone caches

- Symptom. Standalone Hook fixtures failed to import the project policy. A disabled project channel could also make a later merge appear already reviewed.
- Cause. The hand-built cache omitted a shared module. A remote version alone cannot track which channels have reconciled.
- Fix. Ship identical policy modules in both packages, exercise the standalone cache and preserve a separate last-merged value for each channel. Bind grants to a local epoch, including prior knowledge approvals.
- Boundary. Older binaries have no assignment enforcement. Keep legacy evidence per directory and combine only explicitly authorized reads. Keep permissions and recovery plans off the wire.

## Manager 0.1.0 · independent installation and folder changes

- Symptom. An installation with only Keeper and Sync had no browser entry. A subsequent folder move could initially display the previous job's completion.
- Cause. A separate development dashboard is unavailable from an installed plugin cache. The browser also retained a completed status while the next job was submitted.
- Fix. Package Manager with its own MCP and local assets. Open the dashboard on demand. Clear the previous result at confirmation and follow the Sync journal. Test a fresh installation, an initial binding and a second move in the same isolated session.
- Boundary. A successful browser launch does not grant project access. Verify companion versions, scope and effective roots separately. A completed move verifies the transferred tree and managed references only. Check external applications separately.
