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
