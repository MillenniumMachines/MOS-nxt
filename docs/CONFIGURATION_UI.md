# nxt Configuration UI Guide

## Overview

The nxt Configuration UI is a comprehensive web-based interface that replaces the legacy G8000 configuration wizard. It provides direct, real-time editing of all nxt settings through an intuitive interface within Duet Web Control.

## Accessing the Configuration UI

1. Open Duet Web Control in your browser
2. Navigate to **Control** → **nxt**
3. Select the **Configuration** tab

## Configuration Sections

### 1. Feature switches

Each feature section (Touch Probe, Toolsetter, Outputs: Coolant and Fans, Machine Power, Fourth Axis, Tool Changer, RGB / Work Light) starts with its **Enable** switch. The section header shows whether the feature is **On**, **Off** or **Needs setup**. Needs setup means a required sensor or output isn't set yet: the switch is greyed out and the hint under it says what's missing.

The touch probe's deflection and the toolsetter's position are measured in Calibration with the switches on, so the switches don't wait for them. Until they're measured, the header shows **On, not measured yet**. You can save in between: jobs don't start until the deflection is measured (`M4006`), and a tool change without a toolsetter position has you set Z by hand (`G37.1`).

**Changes are applied immediately** to the object model when toggled. **Save Configuration** keeps them after a restart.

### 2. Spindle Configuration

Configure your CNC spindle parameters:

| Setting | Description | Example |
|---------|-------------|---------|
| Spindle ID | RRF spindle index (0-based) | `0` |
| Acceleration Time | Time for spindle to reach target speed | `10` s default if unset; ArborCTL VFD Apply writes the real ramp |
| Deceleration Time | Time for spindle to stop | Same ownership: hold-to-measure, or VFD tab when ArborCTL is live |
| VFD run inputs | How the VFD's run inputs are wired (`M950 T`): **Enable + Direction** (`T0`, RRF default) or **Forward + Reverse** (`T1`, separate FOR / REV inputs) | The machine config's type until you choose one |

**Usage Notes:**
- Spindle ID should match your RRF configuration
- **VFD run inputs** shows only for a spindle with a direction / reverse pin, and not when ArborCTL is live (it runs the VFD over RS-485, so the run inputs aren't used). It can only be changed while the spindle is stopped. It applies at once and is kept as `nxtSpindleType` when you **Save**; `nxt.g` re-applies it after the board pack (`nxt-spindle-type-apply.g`), for machines with or without pack loading. Choose **Forward + Reverse** for a VFD wired with separate FOR and REV run inputs: with Enable + Direction, `M4` turns both inputs on and the VFD shows REV but doesn't run, with no error (#29).
- Acceleration/deceleration times are the full wait ceiling for M3.9/M4.9/M5.9 (and the VFD ramp when Apply pushes `J`/`K`). Boot default is **10 s**. With ArborCTL, those macros use ArborCTL's ramp times, return as soon as the VFD reports ready/stopped (a reading from 3 daemon passes after the command), and keep waiting past the ramp time while the VFD is still changing speed (`M5.9` up to 3 times, `M3.9`/`M4.9` up to 3 times or 30 s, whichever is longer; they say so, and the time should then be raised). If the VFD doesn't report it, `M3.9`/`M4.9` stop the job and `M5.9` asks you to confirm the spindle has stopped (see GCODE.md). When ArborCTL firmware is live, Configuration disables hold-to-measure and shows the VFD ramp; **VFD Apply** persists `nxtSpindleAccelSec` / `nxtSpindleDecelSec`.
- With ArborCTL + RS485 VFD: keep `arborctlDaemonEnabled` **true** (it is paused only during plugin ZIP updates). Prefer **`M3.9` / `M4.9` / `M5.9`** over plain `M3`/`M5` so nxt waits on `arborVFDStatus` and stops the job if ArborCTL can't reach the VFD. Plain `M3` only updates RRF spindle OM; the daemon must be running for the drive to spin. Huanyang: after Apply, confirm keypad **`PD001=2`** and **`PD002=2`**, then power-cycle the VFD.

### 3. Touch Probe Configuration

Configure your touch probe settings:

| Setting | Description | Example |
|---------|-------------|---------|
| Touch probe sensor | RRF probe index | `0` |
| Invert pin (active low) | Pin polarity (`!` in `M558 C"…"`); see [Pin polarity at boot](#pin-polarity-at-boot) | on |
| Probe tip radius | Radius of probe tip for horizontal compensation | `1.5` mm |
| Deflection X / Y | Measured in Calibration with the 1-2-3 block (mm). Z isn't used and stays 0, so it has no field | `0.025` / `0.025` |

**Additional Features:**
- **Go to Calibration** button: opens the Calibration tab, where step 2 measures the deflection
- Manual input supported for pre-calculated deflection values. A deflection typed here and saved is recorded as right for the steps/mm and backlash in use at Save

### 4. Toolsetter Configuration

Configure your toolsetter (for automatic tool length measurement):

| Setting | Description | Example |
|---------|-------------|---------|
| Toolsetter sensor | RRF probe index | `1` |
| Invert pin (active low) | Pin polarity (`!` in `M558 C"…"`); see [Pin polarity at boot](#pin-polarity-at-boot) | off |
| Toolsetter position | X, Y, Z in machine coordinates | `[150.0, 150.0, -5.0]` |

**Position Editor:**
- Click the pencil icon to open the position editor dialog
- Enter X, Y, and Z coordinates separately
- Position is stored in machine coordinates (not work coordinates)

#### Pin polarity at boot

Ticking or unticking **Invert pin** sends `M558` at once and saves `nxtTouchProbeInvert` / `nxtToolSetterInvert`. Until saved, they're off for the touch probe and on for the toolsetter, as in the RRF-Configs Scylla configs. At boot, the board pack's `touchprobe.g` and `toolsetter.g` apply them, unless:

- `0:/sys/touchprobe.g` or `0:/sys/toolsetter.g` exists (a MillenniumOS migration always has `toolsetter.g`). The pack runs that file instead, so the pin is set there. Edit the pin in the file, or delete the file to use the setting.
- The board pack isn't loaded (Pack load preference Off). The machine config sets the pins.

In both cases the panel shows a warning under the checkbox, because a change there only lasts until a restart.

### 5. Board & profile

Select the machine platform and board pack that match your hardware. Platforms are listed from the build-time manifest (`macros/nxt-config/`).

| Control | Description |
|---------|-------------|
| **Platform** | e.g. `v1.5`, `v1.6`, `v2.0-milo`, `v2.0-miley`, or `custom` — sets `global.nxtPlatformProfile` |
| **Board profile** | Override `global.nxtBoardShortNameOverride` or leave Auto (first board in object model) |
| **Motor supply (Scylla)** | Required for Scylla packs: `24` or `48` V variant |
| **Apply platform sys files** | Uploads `homeall.g`, `homex.g`, `homey.g`, `homez.g` (and `homea.g` when present) from `nxt-config/machine/<profile>/` to `0:/sys/` (deploy-only, not boot), and the board pack's `board.txt`. A file there whose content changes is first copied to `0:/sys/nxt-backup/<date>_<time>/`. With Pack load preference Off, the confirm warns that the files are probably the machine's own. The result, with the backup folder, shows under the button; if a file can't be read, nothing is written. Home all order: Z → A if present → X+Y |
| **Save Configuration** | Writes `nxt-user-vars.g` (expected pack path as a comment) and syncs bootstrap sentinels |

The boot and board-file details are under **Advanced: boot and board files**, collapsed by default:

| Control | Description |
|---------|-------------|
| **Pack load preference** | **Auto** — Save creates `0:/sys/nxt-board-bootstrap.requested`. **Off** — Save removes it. |
| **Boards found** / **Main board** | Boards in the object model; the main board's short name picks the pack when Board profile is Auto |
| **Board pack file** | The `entry.g` path the pack loads from |
| **Platform bundle on SD** | Deployable sys files and board `entry.g` paths for the selected platform |
| **Check SD board packs** | Compares bundled manifest to `0:/sys/nxt-config/` (stale plugin warning) |
| **Copy config.g lines** / **Create nxt-user-pinmap.g** | For machines that set up the board in their own `config.g` |

When you change platform, the UI may prompt to deploy homing files for that platform immediately. Homing direction requirements differ between v1.5, v1.6, V2.0 Milo, and V2.0 Miley — see [NXT_BOARD_HOMING.md](NXT_BOARD_HOMING.md).

Platform **Custom** expands Configuration with:

| Section | Globals / codes |
|---------|-----------------|
| Travel min/max (XYZ required; A optional) | `nxtCustom*Min/Max` → `M208` |
| Endstop pin(s) + Min/Max side | `nxtCustom*EndstopPin` (`pin` or `pin1+pin2`), `*HomeAt` → `M574` |
| Steps/mm | `nxtCustom*Steps` → `M92` |
| Drive map (multi-drive OK) | `nxtCustom*Drives` → `M584` overlay |
| Drive direction | `nxtCustomDriveDirs` → `M569` |
| Motor current (mA) | `nxtCustom*Current` → `M906` |

**Save** writes `nxt-user-vars.g` and regenerates overlays under **`0:/sys/nxt-user-custom/`** (not in the plugin ZIP — survives reinstall) plus direction-aware `0:/sys/home*.g` (including `homea.g` when A is fully configured). Stock `machine/custom/*.g` stubs only `M98` those user files when present. Board pack files stay stock; custom overlays run after the board pack.

If you previously saved overlays only under `0:/sys/nxt-config/machine/custom/`, open Configuration and **Save** once after upgrading so files are rewritten to `nxt-user-custom/`.

**A axis (optional):** Same field set as XYZ. Leave A blank, or complete min/max, home side, endstop pin(s), drives, steps, and current. Multi-pin endstops use ordered chips stored as `pin1+pin2` for `M574 P"…"`.

**Reload** re-runs `M98 P"nxt-user-vars.g"` and shows warnings if bootstrap files or pack paths do not match saved intent (draft expected path vs `nxtBoardPackEntry`).

Pack loading vs homing deploy: [NXT_BOARD_CONFIG.md](NXT_BOARD_CONFIG.md).

### 6. Outputs: Coolant and Fans

Configure GPIO outputs from **named board pins** (Mist, Coolant, Aux, …). On Scylla, the board pack creates gpOut ports **aux0 → aux1 → aux2 → coolant → mist → relay** (P0–P5). The motor/VFD relay (P5) is set up under [Machine Power](#7-machine-power). Aux0–2 are 24 V rails.

| Setting | Description | Example (Scylla preferred) |
|---------|-------------|----------------------------|
| Aux 0 / 1 / 2 | Spare aux MOSFET outputs (24 V). nxt never switches them; each gets a test button and a global (`nxtAux1ID` / `nxtAux2ID` / `nxtAux3ID`) for your own macros | Aux0 P0 / Aux1 P1 / Aux2 P2 |
| Air Blast | Any free named gpOut | — |
| Mist Coolant | Prefer Mist pin | Mist P4 (`A.7`) |
| Flood / Coolant | Prefer Coolant pin | Coolant P3 (`C.4`) |
| Extraction fan | Enclosure fan, on with mist or flood; power 0–100 % | Aux0 P0 (clear Aux 0 first) |
| Intake fan (optional) | Fresh-air fan, runs with the extraction fan; power 0–100 % | Aux2 P2 (clear Aux 2 first) |
| Spin-up / Run-on | Seconds before the coolant starts / after `M9` | 0 / 30 |
| Board pins as fans | Multi-select → `M950 F` instead of gpOut | Default Aux1 (PA_5, UEB wiring; any motor voltage) |
| UART accessory | Single device on PD8/PD9 | Off / PanelDue / TFT / Pendant |

**Usage Notes:**
- Dropdown entries show the board label from `pinmap.json` and the gpOut port, e.g. `Coolant (P3)`; the port is the number `M42 P…` and the role globals use
- Clear a field to unassign; pins used by another role or selected as fans are disabled
- Coolant IDs drive M7 / M8 / M9 via `M42 P{id}`
- **Output test:** hold to energize (`M42` for gpOut, `M106` for fan-mode); release turns OFF (pointer capture avoids the old mouseleave race)
- Fan / UART hardware changes need **Save** then **reboot** (or board pack reload) so `M950` / `M575` re-run
- Pulse timing requires `macros/system/daemon.g` (enabled by default via `global.nxtDaemonEnabled`)
- When pulsing is enabled for a type, `M7`/`M8` turn that output on in cycles; `M9` stops pulsing immediately
- Pause saves coolant **intent** (not instantaneous OFF phase) so resume restores pulsing correctly
- Enclosure fans follow the mist / flood request, not the pulse phase. The run-on is counted by the daemon. An always-on electronics fan belongs in **Board pins as fans** instead
- The Aux 0 / 1 / 2 roles only label a pin. To use an Aux pin for air, mist, flood or an enclosure fan, clear the Aux role first; the board pack then leaves it empty at boot instead of giving the pin back

### 7. Machine Power

Operator-confirmed control of the motor / VFD contactor. On Scylla the contactor is on the relay output, so there is no pin to pick: when `estop.g` sets up the relay as RRF's ATX power, as the RRF-Configs Safety Net does, nxt switches it with `M80` / `M81`; otherwise it's **gpOut P5 on PD_5**, created by the board pack (`M42`). On other boards, choose the **Relay** pin here, or set up ATX power in your config. Enable **Machine Power** (`nxtFeatureMachinePower`), then arm and disarm the contactor from Status or with `M80.9` / `M81.9` ([#170](https://github.com/MillenniumMachines/MOS-nxt/issues/170)). Don't put coolant, fan or Aux roles on the relay pin.

**E-stop input** is the gpIn your `estop.g` sets up for the E-stop (`M950 J…`), and **Reads when pressed** is what it reads while the E-stop is pressed: 1 with `M581 … S1`, 0 with `S0`. The list shows each gpIn with its reading now, so press the E-stop to see which one changes. Status and `M80.9` won't arm while it reads pressed. The default is gpIn 0 reading 1, as `nxt-estop.g.example`; RRF-Configs `estop.g` files that use `M950 J1` need gpIn 1. **None** turns the check off. When the input isn't set up, Configuration and Status say so ([#180](https://github.com/MillenniumMachines/MOS-nxt/issues/180)).

## Configuration Actions

### Save Configuration

The **"Save Configuration"** button goes through **`persistNxtUserConfig`** ([`ui/src/utils/nxtUserConfigPersist.ts`](../ui/src/utils/nxtUserConfigPersist.ts)): full replace of **`/sys/nxt-user-vars.g`**, idempotent bootstrap + `nxt-custom.requested` sync, one `ensureCustomGlobals` when Custom, and Custom pack/homing deploy when Platform=Custom.

**Calibration Save** and **Apply platform sys (Custom)** use the same helper so sentinels stay consistent (Calibration no longer writes user-vars alone without bootstrap/custom sync).

Runtime values are still updated immediately via `set global.*` when you change fields; use **Save Configuration** when you want those values persisted across reboots in `nxt-user-vars.g`.

### Reload Configuration

The **"Reload"** button:

- If **`nxt-user-vars.g` exists** on SD (`global.nxtUserVarsPresent`): runs **`M98 P"nxt-user-vars.g"`**, then syncs the form from the object model.
- If the file is **missing** (first install): **no error** — the form is rebuilt from live nxt globals, MillenniumOS `mos*` globals (when present), and singleton auto-picks (e.g. one spindle → ID 0). Use **Save Configuration** to create `nxt-user-vars.g`.

Use Reload to apply hand-edits on the SD card, discard unsaved form changes, or refresh after external `set global.*` changes.

**Note:** Field edits apply to the object model on every change (`set global.*`). You do **not** need to tab out of a field before **Save** — Save writes the current form (`configDraft`), not stale values from blur-only sync.

## Probe deflection, steps/mm and backlash

These are measured in the **Calibration** tab, not here: the deflection and steps/mm with a 1-2-3 block, backlash with a dial or digital indicator. See [CALIBRATION.md](CALIBRATION.md). The Touch Probe section's **Go to Calibration** button opens that tab, and its deflection fields take a value measured another way.

## How Configuration is Stored

### Object Model (Runtime)
All configuration values are stored as RRF global variables:
- Changes are immediate and affect running macros
- Values persist until machine restart
- Accessed via `global.variableName` in G-code

### File Persistence

On the machine, configuration lives on the SD card as **`0:/sys/nxt-user-vars.g`**; the UI saves it via **`rr_upload?name=/sys/nxt-user-vars.g`** (full-file HTTP upload):

- Loads automatically when nxt starts (`M98 P"nxt-user-vars.g"` from `nxt.g`) when the file exists
- If the file is missing at boot, nxt still loads (`global.nxtConfigPending = true`) so this panel is available — review settings and **Save** to create the file
- Survives machine restarts
- Can be edited manually on the SD card if needed
- **Probe repeatability** (G6512 sample count, pair tolerance, retries) is **not** in `nxt-user-vars.g` — defaults live in **`nxt-vars.g`**. The plugin ships **`0:/sys/nxt-user-overrides.g.example`** on SD; copy it to **`nxt-user-overrides.g`** to enable overrides. Only **`nxt-user-overrides.g`** is loaded (never the `.example` file), and only **last** in `nxt.g` before **`global.nxtLoaded`** is set (after board pack, boot checks, plugins, and RGB).

**Custom globals:** Declared in **`nxt-custom-globals.g`** (`if { !exists }` → `null`) from `nxt.g` before user-vars. Saved **`nxt-user-vars.g`** only **`set`**s non-null Custom values. See [OM_GLOBAL_SIZE.md](OM_GLOBAL_SIZE.md).

### Configuration Flow
```
User edits field
    ↓
Value validated in UI
    ↓
G-code sent: set global.variableName = value
    ↓
Object model updated
    ↓
"Save Configuration" button → `rr_upload` full replace of `/sys/nxt-user-vars.g`
```

## Best Practices

### Initial Setup
1. Start with all features disabled
2. Configure spindle parameters first
3. Enable and configure one feature at a time
4. Test each feature before enabling the next

### Touch Probe Setup
1. Configure touch probe sensor ID and tip radius
2. Install touch probe on machine
3. Enable touch probe feature
4. Measure the deflection in Calibration, step 2, with a 1-2-3 block ([CALIBRATION.md](CALIBRATION.md))
5. Verify deflection value is reasonable (typically 0.01-0.05mm)

### Tool Setter Setup
1. Configure tool setter sensor ID
2. Enable tool setter feature
3. Run datum setup (`M5016`) in Calibration, step 0: it measures the toolsetter and the reference surface ([TOOLSETTING.md](TOOLSETTING.md))
4. Save

### Troubleshooting

**Problem: Changes not saved after restart**
- Solution: Click "Save Configuration" button to persist to file

**Problem: Probe deflection seems incorrect**
- Solution: Measure the block again in Calibration, step 2; see the warnings table in [CALIBRATION.md](CALIBRATION.md)
- Verify reference block dimensions are accurate
- Check that probe tip radius is set correctly

**Problem: Tool setter position incorrect**
- Solution: Run datum setup (`M5016`) again in Calibration, step 0, or edit the position here
- Verify position is in machine coordinates, not work coordinates

**Problem: Feature toggle doesn't enable**
- Solution: Check that required settings are configured first
- Verify sensor IDs are valid
- Check RRF configuration matches

## Advanced Configuration

### Manual Variable Setting
You can also set configuration variables manually via G-code:

```gcode
; Enable touch probe
set global.nxtFeatureTouchProbe = true

; Set probe deflection {X,Y,Z} positive magnitudes (mm); Z isn't used, keep it 0
set global.nxtProbeDeflection = {0.025, 0.025, 0.0}

; Set spindle parameters
set global.nxtSpindleID = 0
set global.nxtSpindleAccelSec = 3.0
```

### Configuration Backup
To backup your configuration:
1. Copy `0:/sys/nxt-user-vars.g` off the board (operator Save overlay).
2. Copy `0:/sys/nxt-user-tools.g` if you keep a persisted tool library.
3. Copy `0:/sys/nxt-user-wcs.g` if you keep probed workplace origins (`G10 L2` and probed skews, written by `nxt-user-wcs-sync.g` after **M6520** / **nxt-wcs-apply**).

### Configuration Restore
To restore configuration:
1. Copy the backed-up `nxt-user-vars.g` to `0:/sys/`.
2. Restore `nxt-user-tools.g` and/or `nxt-user-wcs.g` the same way if you use them.
3. Click "Reload" in Configuration UI (or `M999` / power cycle so `nxt.g` loads the files).

## Related Documentation

- [Board configuration & pack layout](NXT_BOARD_CONFIG.md)
- [Homing requirements (v1.5 vs v1.6 / v2.0-milo / v2.0-miley / custom)](NXT_BOARD_HOMING.md)
- [UI Implementation Details](UI_IMPLEMENTATION.md)
- [Features Overview](FEATURES.md)
- [Development Roadmap](ROADMAP.md)
- [Legacy G8000 Wizard](DETAILS.md#g8000-mos-configuration-wizard)
