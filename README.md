# Session Sync

A Chromium Manifest V3 extension that detects changes to a configured site's Supabase authentication cookie and updates a GitHub Actions secret.

## Install

1. Download `session-sync-v2.0.1.zip` from the [latest release](https://github.com/kdkim2810/session-sync/releases/latest).
2. Extract the ZIP to a folder.
3. Open `chrome://extensions` (or `edge://extensions`), enable Developer mode, and choose **Load unpacked**.
4. Select the extracted folder containing `manifest.json`.

## Connect

1. Create a GitHub fine-grained personal access token limited to the target repository, with **Actions: Read and write** permission.
2. Enter the token in the extension popup and connect.
3. Sign in to the target website. Cookie changes are debounced and synchronized automatically. The popup also provides a manual sync action.

The token is stored in the browser's local extension storage. It is not committed to this repository or sent to a third-party service. The session payload is encrypted with the target repository's GitHub Actions public key before upload.

## Scope

The extension reads only the configured authentication cookie names from the configured website origin. It writes only the configured GitHub Actions secret in the configured repository.

## Notes

- This repository contains no personal access token, login credentials, or session values.
- Loading an unpacked extension does not provide automatic extension-version updates. After a new release, download the updated ZIP and reload the unpacked extension. A browser-store release or managed update channel would be needed for automatic extension updates.
