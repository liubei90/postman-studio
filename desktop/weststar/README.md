# Postman Studio Weststar desktop shell

This directory packages Postman Studio as a Windows desktop application using a minimal Weststar `--app` build (normal window decorations, no browser chrome). The Node launcher starts the existing Postman Studio host in-process on an ephemeral `127.0.0.1` port, opens it in Weststar, and stops the host when the window closes. Data stays in the regular Postman Studio SQLite database (default `~/.local/share/postman-studio/postman-studio.db`).

## Files

- `main.mjs` — cross-platform Node launcher; packaged at `app/main.mjs` beside `app/api`, `app/web`, `weststar/`, and `node/`.
- `patches/weststar-app-mode.patch` — minimal `--app` window-mode patch against upstream Weststar commit `972a3d150d75d967996ccee130bdd520f4a70d6d`.
- `windows/launcher.c` — hidden-console Windows GUI launcher (`postman-studio.exe`).
- `windows/portable.nsi` — single-file portable NSIS exe (extracts runtime once into `%LOCALAPPDATA%\\PostmanStudio` and runs it).
- `windows/installer.nsi` — single-file NSIS installer exe.

## Local development run (Linux)

```sh
pnpm run build
POSTMAN_STUDIO_WESTSTAR_BIN=/path/to/weststar node desktop/weststar/main.mjs
```

Headless smoke check:

```sh
POSTMAN_STUDIO_WESTSTAR_BIN=/path/to/weststar POSTMAN_STUDIO_DESKTOP_SMOKE=1 \
  POSTMAN_STUDIO_DESKTOP_SMOKE_OUT=/tmp/postman-smoke.txt node desktop/weststar/main.mjs
```

## Windows packaging

Run the **desktop-weststar-windows** GitHub Actions workflow manually, push a `desktop-v*` tag, or dispatch it with a `release_tag` input. It builds patched Weststar with MSYS2 UCRT64, stages the Node runtime + API runtime + web dist, compiles `postman-studio.exe`, and produces:

- `PostmanStudio-Portable.exe`
- `PostmanStudio-Setup.exe`
- `SHA256SUMS.txt`

The workflow runs the staged app and the portable exe in headless smoke mode before uploading artifacts. On a `desktop-v*` tag push or when `release_tag` is supplied to manual dispatch, it also creates/updates the GitHub Release with those three assets (requires `contents: write`):

```sh
git tag desktop-v0.1.0 && git push origin desktop-v0.1.0
# or without a local tag:
gh workflow run desktop-weststar-windows.yml -f release_tag=desktop-v0.1.0
```
