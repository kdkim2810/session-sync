# Session Sync

Chromium Manifest V3 extension for syncing the Happy Daenak signed-in session to the `HAPPY_STORAGE_STATE_RAW` GitHub Actions secret in `kdkim2810/inven-auto`.

## Install / update

1. Download the ZIP from [Releases](https://github.com/kdkim2810/session-sync/releases/latest).
2. Extract it to a stable folder.
3. In Edge, open `edge://extensions`, enable Developer mode, and choose **Load unpacked** once.
4. For a later manual update, replace the files inside that same folder and press the extension's **Reload** button. Do not remove the extension or load it from a different folder: doing so can change its extension ID and clear its locally stored PAT.

Unpacked extensions do not receive automatic browser updates. Automatic updates require publication and approval through a browser extension store; this repository does not currently have a published Edge Add-ons / Chrome Web Store listing.

## GitHub connection

Create a fine-grained PAT restricted to `kdkim2810/inven-auto` with **Repository permissions → Secrets: Read and write**. Enter it once in the extension popup and connect. The token is stored in `chrome.storage.local`; it is not committed to this repository or sent to a third-party service. Keep the same installed extension ID and profile to retain it.

The extension encrypts the Playwright storageState using the repository's GitHub Actions public key before sending the Secret update request.

## Diagnostics

The popup shows each stage separately:
- active Happy Daenak tab validation
- page Local Storage / Session Storage access
- Supabase auth key grouping and session parsing
- cookie API scan
- storageState serialization
- GitHub public-key retrieval
- sealed-box encryption
- Secret update request

The **Copy diagnostics** action includes storage and cookie key names only. It never includes cookie values, local/session storage values, PAT contents, access tokens, or refresh tokens.

## Scope and limitations

- Site origin: `https://www.xn--b20bo9bgx6cnga.com/`
- Target repository: `kdkim2810/inven-auto`
- Target Secret: `HAPPY_STORAGE_STATE_RAW`
- No session data is sent to a third-party backend.
- GitHub accepts the Secret update request with HTTP 204, but the Secret's encrypted value cannot be read back through the GitHub API. End-to-end automation should be verified by the next `inven-auto` workflow run.

## Development

Run from `extension/`: `npm ci`, `npm test`, `npm run build`. To release, set the same new version in `manifest.json`, `package.json` and `package-lock.json` (`npm version <x.y.z> --no-git-tag-version` updates the last two) and merge to `main`. An already published version is never replaced.
