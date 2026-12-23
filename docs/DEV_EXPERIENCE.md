# Development notes

## Sync 0.3.0 · Windows exchange fixture

- Symptom. Node.js 24.13.1 on Windows exited with status 0xC0000409 in the first two-device exchange test.
- Cause. The failure was isolated to the recursive directory copy in the test fixture with non-ASCII directory names. The native cause remains unconfirmed.
- Fix. Simulate the transport by copying individual immutable JSON files between two isolated folders. Re-run the exchange suite and the full suite.
- Scope. This concerns the test harness. The plugin leaves transport to the user's private folder provider.
