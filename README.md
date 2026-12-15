# Session Sync

A Chromium Manifest V3 extension that detects changes to a configured site's Supabase authentication cookie and updates a GitHub Actions secret.

## Build

Requirements: Node.js 22+

```sh
cd extension
npm install
npm run build
```

The distributable is created in `extension/dist`.

## Setup

1. Build or download the extension and load the `dist` directory from `chrome://extensions` with Developer mode enabled.
2. Create a GitHub fine-grained personal access token limited to the target repository, with **Actions: Read and write** permission.
3. Enter the token in the extension popup and connect.
4. Sign in to the target website. Cookie changes are debounced and synchronized automatically. The popup also provides a manual sync action.

The token is stored in the browser's local extension storage. It is not committed to this repository or sent to a third-party service. The session payload is encrypted with the target repository's GitHub Actions public key before upload.

## Scope

The extension reads only the configured authentication cookie names from the configured website origin. It writes only the configured GitHub Actions secret in the configured repository.

## Notes

- This repository contains no personal access token, login credentials, or session values.
- Loading an unpacked extension does not provide automatic extension-version updates. A browser-store release or managed update channel would be needed for that.
