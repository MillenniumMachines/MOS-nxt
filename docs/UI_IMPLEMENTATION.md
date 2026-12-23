# nxt UI Plugin

This directory contains the Vue.js-based UI plugin for **nxt** that integrates with Duet Web Control (DWC).

## Phase 2.1 Implementation Status

✅ **Completed:**
- Plugin scaffolding and directory structure
- `plugin.json` manifest file for DWC registration
- Main Vue plugin entry point (`src/index.ts`)
- Base component with common functionality (`BaseComponent.vue`)
- Main layout component (`nxt.vue`)
- Core Status Widget for persistent machine status display
- Action Confirmation Widget (kept; not mounted — stock DWC modal owns M291)
- Component registration system for modular organization
- Localization support (English)
- Integration with nxt global variables

## Phase 2.2 Implementation Status

✅ **Completed:**
- Configuration Panel component for direct settings editing
- Feature toggle system (Touch Probe, Tool Setter, Coolant Control)
- Spindle configuration interface
- Touch probe configuration interface
- Tool setter configuration interface
- Coolant control pin mapping interface
- Probe Deflection Measurement Wizard with step-by-step workflow
- Manual deflection input capability
- Real-time configuration updates to object model
- Configuration save/reload functionality
- Localization strings for configuration UI

## Components

### Core Components
- **`nxt.vue`**: Main dashboard layout with tabbed interface
- **`BaseComponent.vue`**: Foundation component with common properties and methods

### Panel Components
- **`StatusWidget.vue`**: Persistent status bar showing tool, WCS, spindle, and position
- **`ActionConfirmationWidget.vue`**: Unused on dashboard (kept for a future DWC MessageBox hook); stock DWC modal owns M291 ack
- **`MachineStatusPanel.vue`**: Detailed machine and nxt system status
- **`ConfigurationPanel.vue`**: Comprehensive settings interface replacing G8000 wizard
- **`StockPreparationPanel.vue`**: Facing toolpaths for the loaded tool in the active WCS, saved or run as a job ([STOCK_PREPARATION.md](STOCK_PREPARATION.md))

### Wizard Components
- **`ProbeDeflectionWizard.vue`**: Guided wizard for measuring probe deflection using reference blocks

### Override Components
- **`MessageBoxDialog.vue`**: Inert under Vue 3 (stock DWC modal wins); kept for a future override hook

### Placeholder Components
- **`overrides/panels/`**: Ready for DWC panel replacement components
- **`overrides/routes/`**: Ready for DWC route override implementation

## Key Features

1. **Vue 3 Architecture**: Options API components on DWC 3.7's Vue 3, Vuetify 4 and Pinia; `ui/src/compat/` covers the Vue 2 and Vuex call shapes left over from the port
2. **DWC Integration**: Proper plugin registration and store integration
3. **Persistent UI**: Non-blocking status and dialog widgets
4. **Global Variable Integration**: Direct access to nxt backend variables
5. **Modular Design**: Component-based architecture for easy extension
6. **Localization Ready**: i18n support with English strings
7. **Remembers where you were**: the nxt page opens on the tab used last, and Stock Preparation keeps its settings. Both are in DWC's cache (`setPluginCache` in `ui/src/compat/dwcStore.ts`), so they don't write to the board's settings file

# Dialog System Integration

Under DWC 3.7 (Vue 3), **stock DWC `MessageBoxDialog`** is the only M291/M292 ack UI. nxt’s
`MessageBoxDialog` override is inert (App.vue binds DWC’s own import). The nxt dashboard does
**not** mount a second Action Required widget — that caused double `M292` and hung macros
(Calibration / M5016).

`ActionConfirmationWidget.vue` / `nxtMessageBoxRespond.ts` remain in the tree for a future DWC
override hook. Do not re-enable a second ack path until the stock modal can be suppressed.

### Standalone (no SBC): M292 must not await replies

On boards **without an SBC**, DWC uses **PollConnector** (`rr_gcode` + wait on reply sequence).
RRF does not yet return matching per-request G-code replies ([RRF #925](https://github.com/Duet3D/RepRapFirmware/issues/925)). Stock DWC 3.7 `MessageBoxDialog` still `await`s `sendCode(M292)` without `noWait`, so after the **first** prompt OK the UI can hang and never show the next M291. **SBC / DSF** is fine (HTTP response carries the reply).

Duet fixed this on **DWC 3.6 only** (`M292` with `noWait: true`) and did not port it to 3.7+. nxt restores that workaround at plugin load via [`ui/src/utils/nxtPatchM292NoWait.ts`](../ui/src/utils/nxtPatchM292NoWait.ts) (wraps Pinia `machineStore.sendCode` so every `M292` is fire-and-forget). Kits do not need a custom DWC `www` build or an SBC for multi-prompt macros (M5016, tool-change S4, etc.).

nxt also has DWC list folders in pages of 40 files on a standalone board ([`ui/src/utils/nxtPatchFileList.ts`](../ui/src/utils/nxtPatchFileList.ts)). Without a limit, RRF 3.7.1 fills all its output buffers and answers 503 when a page ends on a file with a short name, so `0:/sys` often didn't open in **Files → Explorer** ([#189](https://github.com/MillenniumMachines/MOS-nxt/issues/189)).

Full code map (3.6 commit `d02661dd` vs 3.7 gap, PollConnector hang path, upstream one-liner): [DWC_M292_NOWAIT.md](DWC_M292_NOWAIT.md).
## Configuration UI Details

The Configuration Panel provides a complete replacement for the G8000 wizard with the following features:

### Feature Management
- Each feature section starts with its Enable switch (greyed out until the required sensor or output is set)
- The section header shows On, Off or Needs setup (`featureChip`)
- Changes applied immediately to object model

### Spindle Configuration
- Spindle ID selection
- Acceleration time configuration
- Deceleration time configuration

### Touch Probe Configuration
- Sensor ID configuration
- Probe tip radius input (for horizontal compensation)
- Probe deflection value input
- "Measure Probe Deflection" wizard button

### Toolsetter Configuration
- Sensor ID configuration
- Position vector editor [X, Y, Z]

### Outputs: Coolant and Fans
- Air blast pin ID mapping
- Mist coolant pin ID mapping
- Flood coolant pin ID mapping
- Extraction and intake fan pin ID mapping, power, spin-up and run-on

### Machine Power
- Relay pin ID mapping (boards without the Scylla relay on P5)
- Machine Power (motor / VFD contactor) feature switch

### Probe Deflection Wizard
The wizard guides users through a 5-step process:
1. **Setup**: Prerequisites check (homed, probe configured, reference block)
2. **Block Dimensions**: Input known dimensions of reference block
3. **Measure X**: Probe X axis and record measurement
4. **Measure Y**: Probe Y axis and record measurement
5. **Results**: Calculate deflection, show warnings if needed, apply result

The wizard:
- Uses G6504 (Web probe) to measure block dimensions
- Calculates deflection as difference between measured and known dimensions
- Averages X and Y deflection for final value
- Provides warnings for unusual values (>0.1mm) or inconsistent measurements
- Applies result directly to nxtProbeDeflection variable

## Next Phases

- **Phase 3**: Probing interface and result management
- **Later**: Panel and route overrides for full DWC integration

## Build Process

The UI requires compilation using the DuetWebControl build system. See `docs/BUILD.md` for historical build process documentation.