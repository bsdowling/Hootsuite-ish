# Desktop JS bridge

Tauri starts the local API, which also serves the built UI, then opens the
window on `http://127.0.0.1:8787`. The repo-root `.env` is loaded by the API,
so mock flags keep working. Optional TypeScript helpers for desktop-only IPC
(keychain) can live here in later todos.
