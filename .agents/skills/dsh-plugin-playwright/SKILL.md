---
name: dsh-plugin-playwright
description: Test any DSH / DeepSeek Harness plugin's UI in a real browser with playwright-cli. Use when visually verifying a plugin page, checking responsive layout or theme, reproducing a rendering bug, or when the user says "用 playwright-cli 测插件", "看板截图", "测插件页面", or asks to test a DSH plugin page.
argument-hint: "Plugin directory, and what to verify (visual, range, responsive, empty state…)"
---

# Testing a DSH plugin with playwright-cli

Works for any DSH plugin. The reliable route is a throwaway DSH web instance serving the plugin bundle. The desktop app is Electron-managed and cannot be booted from the CLI; its inspector target (`/json/list` on the inspector port) only exposes the host page, not the plugin renderer.

Routes: real web instance (default; required before reporting success) · static harness (§4b, client.js-only fast loop) · host probes (`node`, `scripts/probe.mjs`, no browser).

## 1. Read the plugin

```powershell
Get-Content <plugin>/package.json
Get-Content <plugin>/cordis.patch.yml
```

Extract the package name (bundle id), the `dsh.client` entry, and the patch insert id. Then skim the client entry to learn the root CSS selector and the controls to exercise (range switches, search, filters, pagination…). All selectors below are placeholders — replace them with the plugin's real ones; never assume names like `.kpi`/`.legend` exist.

## 2. Start a temporary web instance

Back up the web profile, add the plugin as a link dependency + bundle, and trim unrelated third-party bundles so their incompatibility warnings don't bury the plugin (they may also cause side effects against the real DB).

```powershell
$plugin = "<absolute-plugin-path>"
$name   = "<package-name>"          # from package.json
$port   = 8799                      # if busy, pick another free port
$web    = "$env:USERPROFILE\.dsh\profiles\web"

Copy-Item "$web\package.json" "$env:TEMP\web-package.backup.json" -Force
# Edit package.json:
#   dependencies["@local/$name"] = "link:$plugin"
#   dsh.profile.bundles = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@local/$name"]
New-Item -ItemType Directory -Force "$web\node_modules\@local" | Out-Null
New-Item -ItemType Junction -Force `
  -Path "$web\node_modules\@local\$name" -Target $plugin | Out-Null

dsh --profile web --port $port --no-open   # run in background
```

A 401 without a token is expected. Read the URL from this instance's own output: `dsh web: http://127.0.0.1:8799/?token=...`

- Only use the token your throwaway instance prints; never extract it from the user's running desktop app.
- `dsh --profile desktop` errors: `profile "desktop" is managed exclusively by the Electron application`.
- Don't create a fresh profile via `dsh plugin --profile <new> add ...`: it resolves `@deepseek-ai/*` from npm (often an old incompatible version) and can hang. The web profile already has the runtime-provided bundles — edit it instead.

## 3. Open and navigate

```
playwright-cli open                      # once, before any tab-new
playwright-cli tab-new "http://127.0.0.1:<port>/?token=..."
playwright-cli resize 1600 1000
playwright-cli find "<page title or plugin name>"
playwright-cli click "getByRole('button', { name: '<sidebar entry>', exact: true })"
```

- `tab-new` fails with `The browser 'default' is not open` until `open` has run once.
- Sidebar entries often have no `aria-label`; the snapshot may show only `button "<plugin name>"`. Prefer `getByRole` with an exact name, or a snapshot ref (`e70`). `button:has-text(...)` can strict-mode-match a workspace picker too.
- The slot mounts asynchronously: wait after clicking; a second `find`/snapshot confirms it rendered.

## 4. Verify behaviour

Replace `<root>`, `<kpi>`, `<date>` with the plugin's real selectors/values.

```
# exact DOM text and layout (simple, self-contained expressions only)
playwright-cli eval "() => { const el = document.querySelector('<root>'); return el && {text: el.innerText, w: el.getBoundingClientRect().width}; }"
# element screenshot (preferred over full page)
playwright-cli screenshot "<root>"
# responsive: 1600 → 1180 → 860
playwright-cli resize 1180 900
playwright-cli screenshot "<root>"
playwright-cli resize 860 900
playwright-cli screenshot "<root>"
# runtime errors
playwright-cli console error
```

For any control that should change data, capture **before and after** values, not just the final state:

```
playwright-cli eval "() => [...document.querySelectorAll('<kpi>')].map(e => e.innerText)"
playwright-cli click "getByRole('button', { name: '<date>', exact: true })"
playwright-cli eval "() => [...document.querySelectorAll('<kpi>')].map(e => e.innerText)"
```

- Exercise the plugin's actual controls: range switches, search, filters, pagination, empty/missing states. On narrow widths check for overflow and card-height blowups.
- `eval` is a target expression in the CLI; complex quoting (especially Chinese attribute values) can fail. Fall back to a locator (`getByRole`, CSS) or a snapshot ref instead of stuffing everything into one `eval` string.
- A `favicon.ico` 404 is expected noise, not a plugin failure.

### 4b. Fast loop for client-only changes (optional harness)

When only `client.js` changed, a throwaway static harness reproduces the component in seconds without restarting the host — the quickest way to test filters, clicks and derived values.

1. Copy `client.js` to a temp folder; save React 18 UMD builds (`react.production.min.js`, `react-dom.production.min.js`).
2. Add an `index.html` that:
   - defines `window.__ModuleLoader__ = { load({ factory }) { window.__factory = factory } }`
   - stubs `window.fetch` with a deterministic payload matching the plugin's real routes (read `index.js`/`lib/*.js` for the shape), covering ≥2 distinct slices (e.g. range + per-day data)
   - loads `client.js`, calls `factory((id) => id === 'react' ? React : ReactDOM)`
   - calls `plugin.apply({ get, effect })` with a fake `slots.inject/register` that captures the `main` component, then renders it
3. Serve it (`python -m http.server 8798 --directory <temp>`) and open with `playwright-cli`. Click the control, assert the DOM changes, screenshot the component.

Limits: validates client logic and interaction only — not the real host payload or DSH slot integration; host-side files (`index.js`, `lib/*.js`) cannot be validated this way. Once it passes, still run the real web-instance check before reporting success.

## 5. Reload vs restart

- `client.js` only: `playwright-cli reload` re-fetches the bundle (served from disk with a `?rev=` hash) and is usually enough.
- Host changes (`index.js`, `lib/*.js`): the module is already loaded in the running process. Kill the listener and start `dsh --profile web` again. The URL token changes each start.
- If the user reports it's still broken, check whether their desktop app was started before the host edit: the desktop host keeps `lib/*.js` in memory; only a full app restart applies it. A page reload alone cannot add new API fields. State this explicitly instead of assuming the code is wrong.

## 6. Clean up

```powershell
playwright-cli close-all
foreach ($p in $port, 8798) {
  $c = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
  if ($c) { Stop-Process -Id $c.OwningProcess -Force }
}
Copy-Item "$env:TEMP\web-package.backup.json" "$web\package.json" -Force   # in a finally block when scripting
Remove-Item "$web\node_modules\@local\$name" -Force
```

Also kill leftover background `dsh plugin`/`pnpm` child processes, remove the temporary harness folder, and remove a temporary profile if one was created. Confirm in the final status that the temporary dependency, junction, bundle entry, profile edits, harness folder, and listeners are all gone.

## Pitfalls

- Never read the token from the user's running desktop app; only use the token your own throwaway instance prints.
- The desktop inspector (`/json/list`) exposes the host page (Node realm), not the plugin renderer — don't spend time driving the plugin UI through it.
- Don't create a new profile for testing; use the existing web profile.
- Keep the web profile restore in a `finally` block when scripting; losing the backup leaves the user's real web profile modified.
- Trim bundles to `@deepseek-ai/dsh-base`, `@deepseek-ai/dsh-web-app`, and the plugin under test.
- Screenshots land in `.playwright-cli/`. Add it to the repo `.gitignore`; never commit test screenshots.
- `playwright-cli open` first; wait after clicking the sidebar entry — an immediate `find` reports "No matches" while the slot mounts.
- Prefer `getByRole(..., { exact: true })` or snapshot refs over `:has-text` (strict-mode collisions with workspace pickers).
- Use `node` for host probes when possible: this environment's Node has `node:sqlite`; the Electron `ELECTRON_RUN_AS_NODE` invocation can detach and swallow output.
- Long queries are fine: a full report over the real DB takes ~0.5s; the route also caches, so a blank second call usually means "cached", not "broken".

## Useful pairings

- `tdd` — write the failing data/UI test first.
- `diagnosing-bugs` — when the page crashes instead of rendering.
- The plugin's own `scripts/probe.mjs` / `scripts/smoke-route.mjs` — host-side checks that don't need a browser.
