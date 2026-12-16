# nxt UI Plugin Development Guide

## Before you ship any UI feature (mandatory)

`./dist/build-plugin.sh` runs DWC **vue-tsc**. Untyped `.map` / `.filter` / `.find` callbacks in Options API SFCs routinely fail with `Plugin type check failed` / `TS7006: Parameter 'x' implicitly has an 'any' type`. **Annotate callback parameters when you write them** — this is a recurring build breaker. Do **not** use `NXT_SKIP_DWC_TYPECHECK=1` for real UI work. Agent rule: [.cursor/rules/ui-plugin-typecheck.mdc](../.cursor/rules/ui-plugin-typecheck.mdc).

## Overview
This guide explains how to develop the nxt UI plugin within the DuetWebControl workspace. The nxt UI is a Vue 3 / Vuetify 4 plugin that integrates with Duet Web Control **v3.7.1** (pin: `ci/dwc-build-ref`; shipped ZIPs use `auto-minor` `dwcVersion`, e.g. `3.7.1`) on branch **`v0.7.0`**. It runs on DWC's own Vue, Vuetify and Pinia, so their versions follow the DWC pin. Most components still use the Options API; `ui/src/compat/` covers the Vue 2 and Vuex call shapes left over from the port. See [VERSIONING.md](VERSIONING.md).

> [!WARNING]
> **NEVER** edit files within the `DuetWebControl` directory as the nxt plugin is symlinked into it already. All source code changes should be within the `MOS-nxt/ui` directory structure.

## Workspace Structure

the MOS-nxt repo contains the UI plugin source code, which is **symlinked** into the DuetWebControl repository for development:

- **nxt UI Source**: `MOS-nxt/ui/`
- **DWC Repository**: `DuetWebControl/`
- **DWC Plugin Location**: `DuetWebControl/src/plugins/nxt` (symlink to nxt UI source, may need creating)

### Important Files

```
MOS-nxt/ui/
├── plugin.json              # Plugin manifest (id, name, version, etc.)
├── tsconfig.json            # Maps @/* to ../../DuetWebControl/src for editors
└── src/
    ├── index.ts            # Plugin entry point: registration and setup
    ├── nxt.vue             # Main plugin component (Control → nxt tabs)
    ├── components/         # All Vue components
    │   ├── base/           # BaseComponent.vue and shared utilities
    │   ├── inputs/         # Input components
    │   ├── panels/         # Panel components (Status, Configuration, Calibration, Probing, …)
    │   └── overrides/      # DWC component overrides
    ├── layouts/            # NxtShell.vue (registerLayout)
    ├── compat/             # Vue 2 / Vuex call shapes over DWC 3.7's Vue 3 and Pinia
    ├── utils/              # OM helpers, file builders
    └── locales/
        └── en.json         # English translations

DuetWebControl/
├── src/plugins/
│   └── nxt/               # MOS-nxt/ui (see the note on symlinks below)
└── vite/
    └── dwc-plugins.ts     # Discovers src/plugins/<id>/plugin.json as built-in plugins
```

DWC finds the entry point at `index.ts`, `dwc-src/index.ts` or `src/index.ts` in the plugin folder (nxt uses `src/index.ts`). Restart `npm run dev` after adding or removing a plugin folder.

## Setting Up Development Environment

### Start the Development Server

Start the DuetWebControl dev server from the **DWC repository root** and leave it running.

```bash
cd DuetWebControl
npm run dev
```

Vite prints the local URL when it is ready, `http://localhost:3000/` by default (`server.port` in DWC's `vite.config.mts`). Changes hot-reload.

## Accessing the nxt Plugin

### First Time Setup (Plugin Not Enabled)

When you first open DWC, the "Connect to Machine" modal dialog will appear. **Before connecting**, check if the nxt menu item exists in the sidebar:

1. Navigate to `http://localhost:3000/`
2. The "Connect to Machine" dialog will appear
3. **Look at the sidebar behind the dialog** - under **Control**, check for **nxt** and **Tool Library** (separate entries)
4. **If "nxt" menu item is NOT visible**:
   - Click **Cancel** to close the connect dialog
   - Go to **Settings → Plugins**
   - Find **nxt** in the plugin list
   - Click **Start** to enable the plugin
   - **nxt** and **Tool Library** will appear under **Control** in the sidebar
5. **Now connect to the machine**:
   - Click the **Connect** button in the top banner
   - Enter hostname: `<server address>` (port 80 is default)
   - Leave password blank unless configured on the machine
   - Click **Connect**
6. Once connected, use **nxt** (tabs: Status, Configuration, Calibration, Probing, Maintenance, and VFD with ArborCTL) or **Tool Library** (configured RRF tools; mos-atc plugin adds ATC UI) under **Control**

### Every-page CNC status (`registerLayout`)

On DWC 3.7+, nxt registers a custom shell (`ui/src/layouts/NxtShell.vue`, layout id `nxt`) that mirrors DWC’s built-in chrome but swaps the CNC status panel for nxt’s rich `CNCContainerPanel` (tool, WCS, Z offset, spindle, positions). Registration uses `takeoverOnFirstLoad: true` so the first install activates it without a Settings visit. Operators can return to the stock shell via **Settings → Display** or the `/BuiltInLayout` magic URL (see DuetWebControl `CUSTOM-LAYOUT.md`). Re-diff `NxtShell.vue` against DWC `src/layouts/builtin.vue` when bumping `ci/dwc-build-ref`.

### Subsequent Sessions (Plugin Already Enabled)

If the plugin is already enabled (you can see "nxt" in the sidebar):

1. Navigate to `http://localhost:3000/`
2. The "Connect to Machine" dialog will appear
3. Enter hostname: `<server address>`
4. Leave password blank unless configured on the machine
5. Click **Connect**
6. Open **nxt** or **Tool Library** under **Control** as needed

**Note**: The plugin must be enabled (started) at least once. This setting persists in browser localStorage, so you typically only need to enable it once per browser/profile.

## Development Workflow

### Making Changes

1. Edit files in `MOS-nxt/ui/src/`
2. Save the file
3. Vite detects the change and the browser hot-reloads the component
4. Check the dev server's terminal for errors

### Common Development Tasks

#### Fixing TypeScript Errors

All nxt UI code is TypeScript. When you see compilation errors:

1. Check the terminal output for error details
2. Read the RRF Object Model types in `DuetWebControl/node_modules/@duet3d/objectmodel/dist/`
3. Fix type errors in the affected files
4. The dev server will automatically recompile

#### Adding New Components

1. Create component in `MOS-nxt/ui/src/components/<category>/`
2. Export from the category's `index.ts`
3. Import in parent component or `src/index.ts`
4. Register with Vue if it's a global component

#### Checking Browser Console

Use Chrome DevTools or similar to check for:
- Runtime errors
- Vue warnings
- Network request failures
- Plugin load errors

### Testing With the CNC Machine

When connected to the machine:
- Full nxt functionality is available
- Real-time axis positions and machine state
- G-code commands can be sent and tested
- Probing cycles can be executed (use caution!)
- The "Machine Restart Required" banner will disappear once nxt variables are loaded

### Testing Without a Real Machine (Disconnected Mode)

The UI can also be developed while **disconnected** from a CNC machine:

- Most UI components will render with default/fallback data
- The RRF object model provides mock data when disconnected
- Some features may show "Not Available" or disabled states
- The "Machine Restart Required" banner is expected when disconnected
- This is useful for UI layout and styling work that doesn't require live machine data

## Troubleshooting

### Plugin Not Appearing in Plugins List

1. Check that `DuetWebControl/src/plugins/nxt/plugin.json` exists
2. DWC 3.7.1 skips **symlinked** folders in `src/plugins/` (its scan checks `isDirectory()`, which is false for a symlink), so a link made by `dist/setup-dwc-dev-symlink.sh` may not be picked up
3. Restart the dev server after adding the plugin folder

### Compilation Errors

1. Check terminal output for specific error messages
2. Verify all imports are correct
3. Check TypeScript types match RRF object model
4. Ensure all required dependencies are installed

**Plugin ZIP typecheck:** `./dist/build-plugin.sh` runs DWC’s **vue-tsc** on the staged plugin. Errors like `Parameter 'x' implicitly has an 'any' type` or unsafe index access abort with `Plugin type check failed`. After editing `ui/**/*.vue` or `ui/**/*.ts`, fix those types and rebuild **without** `NXT_SKIP_DWC_TYPECHECK=1` (that flag is packaging smoke only). In Options API SFCs, **annotate** `.map`/`.filter` callback params (e.g. `(n: number) => …`) — inference from `this.*` is often lost under DWC’s `noImplicitAny`. See [LOCAL_PLUGIN_BUILD_AND_TEST.md](LOCAL_PLUGIN_BUILD_AND_TEST.md).

### Plugin Won't Start

1. Check browser console for JavaScript errors
2. Verify `plugin.json` is valid JSON
3. Check that `src/index.ts` exports a Vue component as default
4. Look for missing dependencies or incorrect imports

### `can't access property "call", v[ee] is undefined` when starting nxt

This is almost always **404**, **`dwcFiles`**, or **version skew** — see **[PLUGIN_LOAD_TROUBLESHOOTING.md](PLUGIN_LOAD_TROUBLESHOOTING.md)**. Run `node dist/verify-plugin-zip.mjs dist/nxt-*.zip` and `node dist/diagnose-plugin-chunk.mjs dist/nxt-*.zip <host-app.js>`.

**Development (localhost / `npm run dev`):**

1. Ensure the symlink exists: `ls -la DuetWebControl/src/plugins/nxt` → should point at `MOS-nxt/ui`.
   - Create it: `./dist/setup-dwc-dev-symlink.sh [path-to-DuetWebControl]` from the MOS-nxt repo root.
2. After `./dist/build-plugin.sh`, DWC’s `src/plugins/nxt` is removed again — re-run the symlink script (or dev against a fresh `npm run dev` only after the symlink is in place).
3. DWC 3.6 only: do **not** leave a stale nxt entry in `src/plugins/imports.ts` without `src/plugins/nxt/` on disk (regenerate: `node dist/regenerate-dwc-plugin-imports.cjs ../DuetWebControl`).
4. Hard-refresh the browser (Ctrl+Shift+R).

**Installed ZIP on a mill / SBC:**

1. Rebuild and reinstall the latest `dist/nxt-*.zip` (Settings → Plugins → upload). The ZIP must include `dwc/js/nxt-<hash>.js` (and `.css`).
2. DWC on the machine must share the ZIP’s **`plugin.json` `dwcVersion` major.minor.patch** prefix (e.g. ZIP `3.7.1` ↔ host `3.7.1`). Run `./dist/verify-dwc-build-alignment.sh` before `./dist/build-plugin.sh`. See [PLUGIN_LOAD_TROUBLESHOOTING.md](PLUGIN_LOAD_TROUBLESHOOTING.md).
3. Hard-refresh or clear site data for the DWC URL so old `nxt-<hash>.js` chunks are not cached.

If the error persists, open the browser devtools → **Sources**, enable the nxt source map, and note the first stack frame outside the bundler's runtime (that module is the real missing/broken import).

### Hot Reload Not Working

1. Ensure the dev server is still running: `pgrep -af vite`
2. Check for compilation errors in terminal
3. Try a hard refresh in browser (Ctrl+Shift+R)
4. Restart dev server if necessary

### Can't Access nxt Menu Item

1. Plugin must be **started** via Settings → Plugins first
2. Check that route is registered: Open browser console and run:
   ```javascript
   document.querySelector('#app').__vue_app__.config.globalProperties.$router.getRoutes().map(r => r.path)
   ```
3. Look for `/nxt` in the routes list

## Best Practices

### Code Style
- Follow the existing code style in `docs/CODE.md`
- Use TypeScript types from `@duet3d/objectmodel`
- Prefix all global variables with `nxt*`
- Use computed properties over methods where possible

### Component Organization
- Keep components small and focused
- Use `BaseComponent.vue` for shared functionality
- Override DWC components only when necessary
- Document complex logic with comments

### Testing Strategy
- Test UI states while disconnected
- Use `echo` statements for debugging in G-code macros
- Test with DWC in both light and dark themes
- Verify responsive layout at different screen sizes

### Performance
- Avoid expensive computed properties
- Use `v-show` instead of `v-if` for frequently toggled elements
- Lazy-load heavy components when possible
- Monitor Vue DevTools for component re-renders

## Stopping the Development Server

Press **Ctrl+C** in the terminal running `npm run dev`.

## Additional Resources

- **RRF Object Model Docs**: https://github.com/Duet3D/RepRapFirmware/wiki/Object-Model-Documentation
- **DWC Plugin Development**: Check `DuetWebControl/src/plugins/` for examples
- **Vue 3 Docs**: https://vuejs.org/
- **Vuetify Docs** (DWC 3.7 uses Vuetify 4): https://vuetifyjs.com/
- **Pinia Docs** (DWC 3.7's stores, reached through `ui/src/compat/dwcStore.ts`): https://pinia.vuejs.org/

## Quick Reference Commands

```bash
# Start dev server (from DWC directory)
cd DuetWebControl && npm run dev

# Check dev server status
pgrep -af vite

# Check compilation errors
# (Monitor the terminal where npm run dev is running)

# Edit nxt UI source
cd MOS-nxt/ui/src/
```

## Summary

To start developing the nxt UI:

1. `cd DuetWebControl && npm run dev`
2. Wait for Vite to print the local URL
3. Open `http://localhost:3000/` in browser
4. **First time only**: If "nxt" not in sidebar, cancel connect dialog → Settings → Plugins → Start "nxt"
5. Connect to machine at `<server address>` (or work disconnected)
6. Click "nxt" in sidebar to view plugin
7. Edit files in `MOS-nxt/ui/src/` and see changes hot-reload

With `MOS-nxt/ui` in DWC's `src/plugins/nxt`, you work directly on the MOS-nxt files while testing in DWC.

## Code Quality

Before committing changes, it is recommended to run the TypeScript compiler to check for errors:

```bash
cd ui
npx tsc --noEmit
```
