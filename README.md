# nxt — extended tooling for RepRapFirmware (MOS-nxt)

## ⚠️ ⚠️ ⚠️ Please download nxt from the [Releases](https://github.com/MillenniumMachines/MOS-nxt/releases) page only

## Introduction

Cheap and easy manual and automatic work-piece probing, toolchanges, toolsetting and more!

This is an "operations system" rather than an "operating system" in the traditional sense.

We build _on top of_ RepRapFirmware, providing operators of the Millennium Machines Milo and Miley with a new-machinist-friendly workflow for work-piece and tool probing, and safe, effective tool changes.

## Features

- Canned probing cycles usable directly from gcode or via Duet Web Control as named macros.
- Fallbacks to guided manual probing when touch probe and / or toolsetter is not available.
- Safety checks at every step to instill confidence in novice machinists.
- Variable Spindle Speed Control (`M7000` / `M7001`; CAM posts enable this by default).
- Compatible with Millennium Machines Milo GCode Dialect.
- Enclosure fans (experimental): an extraction fan and an optional fresh-air intake fan that run while mist or flood coolant is on, each with its own power setting, plus a run-on after the coolant stops. Not yet tested with a real filter enclosure. See [M7–M9](GCODE.md#m7-m71-m8-m9-coolant-control) and [#30](https://github.com/MillenniumMachines/MOS-nxt/issues/30).

## Usage

Install nxt as described under [Installation](#installation) below.

If you have not already installed a supported RRF configuration, then you should follow the instructions for the [Milo V1.5](https://millenniummachines.github.io/docs/milo_1.5/) or the [Milo V2.0](https://millenniummachines.github.io/docs/milo_2.0/) ([Installing RRF](https://millenniummachines.github.io/docs/milo_2.0/install_rrf/)).

If you are not using a Millennium Machine, you will need to create a compatible configuration yourself.

## Liability

You are fully responsible for running the code contained in this library on your own machine. It has been tested on a number of different machines by different people, and is written from a safety-first perspective, but it is a fool who thinks that they can write software without bugs, and it is a (somewhat lesser) fool to _use_ that software and not expect occasional shenanigans. These shenanigans might cost you money in the best case, and blood in the worst - and by using this software you agree that we are not liable for any losses that might occur to you or others during your use of the software.

It is up to you, and only you, to take the relevant precautions when using nxt - run your tool paths without a workpiece installed and spindle disabled, test the probing routines with soft(er) items (e.g. a roll of tape for bore probe, a cardboard box for block or corner probes), stay away from the machine when it is moving and ___ALWAYS WEAR EYE PROTECTION___!

Remember that this is designed for machines that can really hurt you if you're not careful. This software tries its best to protect you but nothing can stand in the way of a really determined idiot :sweat_smile:

## Bugs, Issues, Support

If you find any bugs or issues, please create an issue on this repository. Best-effort support is available via our [Discord](https://discord.gg/ya4UUj7ax2).

## Changes since v0.7.0-rc9

The release notes list every merged pull request. These are the changes that need something from you, or that change what the machine does.

**After upgrading**

- **Re-run Calibration Phase 1.** Probing no longer averages its fast first touch, and deflection measured before included it ([#55](https://github.com/MillenniumMachines/MOS-nxt/pull/55)).
- **Tool library auto-save opt-out:** if `nxt-user-overrides.g` has `global nxtAutoPersistTools = false`, change it to `set global.nxtAutoPersistTools = false`. Otherwise boot stops with "variable already exists" ([#80](https://github.com/MillenniumMachines/MOS-nxt/pull/80)).
- **`G6508`, `G6509` and `G6520`:** `H` and `I` are now the part's lengths along X and Y, as in the guided cycles. If you call these with `H` and `I` yourself, swap them ([#84](https://github.com/MillenniumMachines/MOS-nxt/pull/84)).
- **Scylla cabinet fan:** the default is now `aux1` (PA5), to match the UEB wiring. If your fan is on PA4, choose `aux0` in Configuration ([#48](https://github.com/MillenniumMachines/MOS-nxt/pull/48)).
- **Milo and Miley V2.0 endstops:** the `v2.0-milo` and `v2.0-miley` packs now invert the X, Y and Z endstop pins, for the LJ8A3-2-Z/AY sensors in the BOM. Other sensors may not need it; see [NXT_BOARD_HOMING.md](docs/NXT_BOARD_HOMING.md) ([#49](https://github.com/MillenniumMachines/MOS-nxt/pull/49)).
- **FreeCAD:** there's a new post for FreeCAD 26.3's machine-based post path, `nxt_machine_post.py`, with machine files for the Milo and Miley. The old post is now `nxt_legacy_post.py` and works as before ([#24](https://github.com/MillenniumMachines/MOS-nxt/pull/24)). The [FreeCAD post README](post-processors/freecad/README.md) says which FreeCAD builds each needs. In the machine post, a `G4` in a Custom operation is in seconds: write `G4 S0.5` for half a second, not `G4 P500` ([#67](https://github.com/MillenniumMachines/MOS-nxt/pull/67)).

**What works differently**

- **Cancelled tool change:** in a job, cancelling a tool change now ends the job, and `stop.g` runs. If you cancel the removal, the old tool stays selected; if you cancel the install, no tool is selected. A change cancelled while resuming a paused job asks you to change the tool again or make an emergency stop ([#101](https://github.com/MillenniumMachines/MOS-nxt/pull/101), [#104](https://github.com/MillenniumMachines/MOS-nxt/pull/104)).
- **`M4000`** asks before it redefines the tool in the spindle as a different cutter ([#63](https://github.com/MillenniumMachines/MOS-nxt/pull/63)).
- **`G37`** measures the loaded tool on the toolsetter and sets its tool length offset, as in MillenniumOS ([#95](https://github.com/MillenniumMachines/MOS-nxt/pull/95)).
- **Tool lengths are saved** to the tool library after each measured tool change ([#56](https://github.com/MillenniumMachines/MOS-nxt/pull/56)).
- **Bore and boss probes** (`G6500`, `G6501`) stop with an error when their touches don't agree within `nxtProbeMaxSampleSpreadMm`, as surface probes already did ([#54](https://github.com/MillenniumMachines/MOS-nxt/pull/54)).
- **Jog position:** `G6502` needs the jog within `C` (5 mm by default) of the pocket centre, and from the panel the pocket must be over 10 mm each way ([#94](https://github.com/MillenniumMachines/MOS-nxt/pull/94)). `G6520` needs it within `E` of the corner ([#92](https://github.com/MillenniumMachines/MOS-nxt/pull/92)).
- **Fusion post:** Low Memory Mode is now off by default, so arcs come out as `G2`/`G3` ([#106](https://github.com/MillenniumMachines/MOS-nxt/pull/106)). Warp speed mode now outputs the `G0` moves it describes ([#87](https://github.com/MillenniumMachines/MOS-nxt/pull/87)).

---

## Information for Advanced users and Developers

The information contained here is for advanced users who want to understand further how nxt works, and what it is capable of. There is no nxt user manual on the Millennium Machines docs site yet; until there is, this README and the [docs](docs/) folder are the reference.

### Notes

- You _must_ be using RRF and DWC **3.7.1** or a later 3.7.x on branch **`v0.7.0`** (a 3.7.1 release candidate is fine). On the Scylla, RRF 3.7.0 moves `G0`/`G1` to the wrong place while `G68` is active, which nxt uses for a probed skew, and the plugin needs DWC 3.7.1 ([#109](https://github.com/MillenniumMachines/MOS-nxt/issues/109)). The 3.7.0 betas aren't supported either: on the Scylla, spindle speed control does not work on 3.7.0-beta.1 ([#29](https://github.com/MillenniumMachines/MOS-nxt/issues/29)). nxt uses meta G-code features that do not exist in earlier versions. For **3.6.x** machines, stay on nxt **`v0.6.0`** releases.

**Reference firmware for development:** When reviewing or extending nxt on branch **`v0.7.0`**, treat **[RepRapFirmware 3.7.1](docs/RRF_REFERENCE.md)** as the evaluation baseline. See [`docs/RRF_REFERENCE.md`](docs/RRF_REFERENCE.md) and [`docs/VERSIONING.md`](docs/VERSIONING.md).
- nxt includes a background daemon loop (source [`macros/system/daemon.g`](macros/system/daemon.g)). Plugin ZIPs ship it as `sd/sys/daemon.install`; [`nxt.g`](macros/system/nxt.g) renames it to `0:/sys/daemon.g` so DSF upgrades do not overwrite an open forever-loop file. If an older install still lists `daemon.g` in the plugin file list, use **Prepare for plugin update** in the UI (or `M6525`) once before upgrading — see [docs/PLUGIN_LOAD_TROUBLESHOOTING.md](docs/PLUGIN_LOAD_TROUBLESHOOTING.md). For custom background tasks, create `user-daemon.g` in `/sys` (nxt runs it each daemon tick). Do not use long-running loops inside `user-daemon.g`.

### RRF Config

You need a working RRF config with all of your machine axes moving in the right direction before you start.

If you can't home your machine, make that work first - following the nxt configuration wizard will be impossible without a machine that moves correctly.

You need to configure your Toolsetter and optionally, Touch Probe, in RRF before trying to use them in nxt.

This involves configuring both of them as Z probes, which can be done with the `M558` command.

**Scylla board packs** ship default `toolsetter.g` (K1 / `PE_7`) and `touchprobe.g` (K0 / `PE_15`, type P5). Place overrides at `0:/sys/toolsetter.g` or `0:/sys/touchprobe.g` if needed. Other boards still need explicit `M558` in `config.g` (or equivalent) above where `nxt.g` is included — for example:

```gcode

; Configure the touch probe as Z-Probe 0 on pin "probe" - mainboard specific, DO NOT COPY AND PASTE!
; Type P5             = filtered digital
; Dive Height H5      = back-off 5mm before repeat probing
; Max Retries A10     = retry probe a maximum of 10 times
; Tolerance S0.01     = when tolerance is reached, stop probing
; Travel Speed T1200  = travel moves run at this speed to the start of the probing location
; Probe Speed F200:50 = initial probe speed runs at 200mm/min, subsequent at 50mm/min
M558 K0 P5 C"probe" H2 A10 S0.01 T1200 F200:50

; Configure the toolsetter as Z-Probe 1 on pin "xstopmax" - mainboard specific, DO NOT COPY AND PASTE!
; Type P8             = unfiltered digital
; Dive Height H10     = back-off 10mm before repeat probing
; Max Retries A10     = retry probe a maximum of 10 times
; Tolerance S0.01     = when tolerance is reached, stop probing
; Travel Speed T1200  = travel moves run at this speed to the start of the probing location
; Probe Speed F300:60 = initial probe speed runs at 300mm/min, subsequent at 60mm/min
M558 K1 P8 C"xstopmax" H10 A10 S0.01 T1200 F300:60

```

#### Tool Definition

You will also want to remove any manual tool definitions from your configuration, as nxt manages tools through the `M4000` and `M4001` custom M-codes - remove any lines in your `config.g` that use the `M563` command, and also any lines which refer to tools which would have been created by these commands (e.g. `G10 P<toolnumber>`).

#### Touch Probe Type Configuration

Some touch probes may not filter their outputs, which means they can be subject to bouncing. This is where, when the switch or detection mechanism inside the touch probe changes state, it flaps between the two states before settling into its' final position. This can cause issues in nxt with protected moves, as we stop moving when the probe is activated or deactivated but by the time we check the probe status, it might have flipped.

The solution for this is to define the touch probe as ID _Zero_ and the probe type as 5 (`M558 K0 P5 C"probe"...`), as in the above example configuration line. This enables filtering in RRF which debounces the probe input. The downside of this is that the probe may respond more slowly, but this is not necessarily a problem as the delay is likely to be accounted for in the deflection values calculated for X and Y. It is also not possible to define more than one probe as type 5, so if you already have a probe that requires type 5 that is _not_ your touch probe then this may be an issue.

Your touch probe may not need filtering, and you can test this by moving it to a different probe ID (2, for example) and changing the type to 8 like the toolsetter definition.

### Warnings and Known Issues

Due to some issues with RRF as it currently stands, there are a small number of situations where you can shoot yourself in the foot when running nxt macros. These are:

- Clicking Cancel on a message box to abort a probing routine may trigger undesired behaviour. Most nxt message boxes use `M291 J1`, and clicking Cancel on one of those only ends the macro that showed the box. The macro that called it carries on, so we could end up running moves that were unexpected. This applies during a print too, because only a message box in the print file itself cancels the whole print. For example, clicking Cancel in the vise-corner prompts of the job-start workpiece probe (`G6600`), or in the Z touch-off after a tool change on a machine without a toolsetter (`G37.1`), lets the print carry on. RRF 3.6.0 added `M291 J2` ([RepRapFirmware#1057](https://github.com/Duet3D/RepRapFirmware/pull/1057)), which lets a macro detect Cancel and stop cleanly. So far nxt uses it only in a few prompts of the web and pocket probing cycles. Switching the rest is tracked in [#128](https://github.com/MillenniumMachines/MOS-nxt/issues/128).

- Memory limits on the `stm32f4` chip are very restrictive - nxt uses quite a lot of global variables for communication between macros and configuration, and is pushing the limits of this chip. You may receive `OutOfMemory` crashes (check `M122` after an unexpected reboot to confirm) if you use global variables in other places in your configuration. The only way around this issue at the moment is to reduce the number and size of global variables in other locations - nxt is already about as efficient as it can be.

#### Open issues tracked for 0.7.x

These are known and tracked for a later 0.7.x release:

- **Emergency stop from a macro** ([#116](https://github.com/MillenniumMachines/MOS-nxt/issues/116)): after an `M112` sent from a macro, for example a UEB E-stop wired through `trigger2.g`, the board stays halted while nxt's daemon keeps looping, and DWC can't reconnect. Power-cycle the board to recover. DWC's own emergency stop button isn't affected.
- **Babystepping** ([#140](https://github.com/MillenniumMachines/MOS-nxt/issues/140)): while a babystep is set (`M290`, or DWC's babystep buttons), probe cycles and tool changes move Z by the babystep each time they return to a position they recorded, and a probed Z origin is off by it. With a positive babystep, their moves to the top of Z fail with "target position outside machine limits". RRF keeps a babystep until you clear it or restart the board, so clear it with `M290 R0 S0` before probing or a tool change.
- **Simultaneous 4th-axis jobs** ([#110](https://github.com/MillenniumMachines/MOS-nxt/issues/110)): experimental and untested, from either post. From Fusion they may make unsafe moves, such as feeds far above the programmed feed. FreeCAD's post doesn't output inverse-time feeds (`G93`) yet, so a toolpath that turns A while cutting gets a mm/min feed on a move that's mostly rotation. Indexed (3+1) jobs aren't affected.
- **Pendant on the PanelDue port** ([#93](https://github.com/MillenniumMachines/MOS-nxt/issues/93)): reported on a Scylla with a pendant on `P3`: DWC stops updating the machine's status and position, while commands still work. Not reproduced yet.
- **Calibration** ([#22](https://github.com/MillenniumMachines/MOS-nxt/issues/22), [#23](https://github.com/MillenniumMachines/MOS-nxt/issues/23)): steps/mm and backlash calibration are still being worked on.
- **Machine Power dialog** ([#35](https://github.com/MillenniumMachines/MOS-nxt/issues/35)): the Activate dialog only appears on the nxt page, not on the Dashboard.
- **Filter fan or mist extraction** ([#30](https://github.com/MillenniumMachines/MOS-nxt/issues/30)): there's no built-in output for one that a job switches on and off.
- **Forward + Reverse VFD wiring** ([#97](https://github.com/MillenniumMachines/MOS-nxt/pull/97)): the Configuration → Spindle setting for a VFD wired to separate forward and reverse inputs (`M950 T1`) hasn't been tested on such a VFD yet. The setting saves and comes back after a restart, but `M3`/`M4` running the spindle each way with speed control is unchecked. If you use it, test it first without a workpiece and let us know how it behaves.

#### Troubleshooting

To help us work out any issues, please run `M7600 D1` and paste the whole output into any issue you create, or attach with any help request in Discord. This output includes the value of nxt specific variables and also the contents of the RRF object model - specifically the limits, move, sensors, spindles, state and tool keys which are essential for debugging nxt functionality (or lack thereof).

---

## Installation

To install the nxt plugin on your physical machine:

1. **Download** the `nxt-vX.X.X.zip` package.
2. In Duet Web Control, navigate to **Settings → Plugins**.
3. Click **Install Plugin** and upload the ZIP. Start the plugin once installed. When you install over an earlier nxt version, DWC may show `Error: Failed to delete 0:/sys/daemon.install`. You can ignore it: the install still completes ([#103](https://github.com/MillenniumMachines/MOS-nxt/issues/103)).
4. **Mandatory Firmware Step:** Open your `0:/sys/config.g` via the System Directory and add `M98 P"nxt.g"` to the end of the file. (If you are upgrading from `mos`, ensure you remove the old `M98 P"mos.g"` and replace it with `nxt.g`).
5. Run `M999` to restart the board and load the new nxt globals.
6. In **Configuration**, select your **platform** (`v1.5`, `v1.6`, `v2.0-milo`, `v2.0-miley`, or `custom`), then **Apply platform sys files** so `0:/sys/home*.g` match that platform ([homing requirements](docs/NXT_BOARD_HOMING.md)).
7. Optional tuning: the plugin installs `0:/sys/nxt-user-overrides.g.example`; copy it to `nxt-user-overrides.g` to override globals last in `nxt.g` before `global.nxtLoaded` is set (probe repeatability, etc.).

## DWC Plugin Development

The nxt UI is a **Vue 3 / Vuetify 4** plugin for [Duet Web Control](https://github.com/Duet3D/DuetWebControl) **3.7.x** on branch **`v0.7.0`** (`dwcVersion` in [`ui/plugin.json`](ui/plugin.json)). It is built inside the DWC tree pinned in [`ci/dwc-build-ref`](ci/dwc-build-ref) and runs on DWC's own Vue, Vuetify and Pinia, so their versions follow that pin (DWC 3.7.1: Vue 3.5, Vuetify 4, Pinia 4). See [docs/VERSIONING.md](docs/VERSIONING.md).

For building and testing **additional** nxt-compatible plugins (sibling repos, catalog, plugin ZIP), see [docs/LOCAL_PLUGIN_BUILD_AND_TEST.md](docs/LOCAL_PLUGIN_BUILD_AND_TEST.md).

### Quick Start

**Prerequisites:** A local clone of [DuetWebControl](https://github.com/Duet3D/DuetWebControl) matching [`ci/dwc-build-ref`](ci/dwc-build-ref) (currently **`v3.7.1`**) with `npm install` completed. Run `./dist/ci-fetch-dwc.sh` to fetch the pinned tree.

```powershell
# 1. Create a directory junction (Windows) — folder name MUST match plugin.json "id"
mklink /J "<DWC_ROOT>\src\plugins\nxt" "<THIS_REPO>\ui"

# On Linux/macOS use a symlink instead:
# ln -s <THIS_REPO>/ui <DWC_ROOT>/src/plugins/nxt

# 2. Start the dev server from the DWC root
cd <DWC_ROOT>
npm run dev
# → http://localhost:8080/
```

On first load: cancel the "Connect to Machine" dialog → **Settings → Plugins → Start "nxt"** → it appears under **Control** in the sidebar.

### What the Plugin Provides

| Tab | Features |
|-----|----------|
| **Status** | Live axis positions (machine + work coords), nxt system health (`nxtLoaded`), feature flags (touch probe, tool setter, coolant) |
| **Configuration** | Globals snapshot, board pack / platform selection (`docs/NXT_BOARD_CONFIG.md`), feature config |
| **Probing** | 11 probing cycles (bore, boss, pocket, block, web, corner, rotation, vise corner, single surface) with parameter forms and result-to-WCS push |
| **Tool Library** _(separate sidebar item)_ | Lists all RRF-configured tools with number, description, radius, status |

### Key Gotcha: `tsconfig.json`

Webpack resolves junctions/symlinks to their **real path**. When `ts-loader` walks up the MOS-nxt repo tree looking for `tsconfig.json`, it won't find one (it's in the DWC root, not here). The included `ui/tsconfig.json` solves this — it mirrors the DWC TypeScript config and maps `@/*` imports back to the DWC source tree. **Don't delete it.**

### Project Structure

```
ui/
├── index.ts                  # Plugin entry point (re-exports src/index.ts)
├── plugin.json               # DWC plugin manifest (id: "nxt")
├── tsconfig.json             # TS config for junction-based dev
├── package.json              # Peer dependencies (three.js for 3D viewer)
└── src/
    ├── index.ts              # Route + i18n + plugin data registration
    ├── nxt.vue              # Main dashboard component (3 tabs)
    ├── components/
    │   ├── base/             # BaseComponent.vue — shared store access
    │   ├── inputs/           # Input components (Phase 2.2)
    │   ├── panels/           # Status, Config, Probing, Tool Mgmt panels
    │   └── overrides/        # DWC component overrides (disabled by default)
    ├── locales/en.json       # English translations
    ├── utils/                # Object model helpers, gcode utils
    └── workers/              # Web worker for toolpath parsing
```

For detailed development workflow, see [docs/UI_DEVELOPMENT.md](docs/UI_DEVELOPMENT.md).

---

## Documentation

- **[docs/NAMING.md](docs/NAMING.md)** - Product (`nxt`), repository (`MOS-nxt`), and DWC plugin wiring
- **[GCODE.md](GCODE.md)** - Complete reference for all nxt G-codes and M-codes
- **[docs/CALIBRATION.md](docs/CALIBRATION.md)** - Comprehensive guide to machine calibration (steps-per-mm, backlash, probe deflection)
- **[docs/STOCK_PREPARATION.md](docs/STOCK_PREPARATION.md)** - Stock preparation UI implementation approach and technical specifications
- **[docs/ROADMAP.md](docs/ROADMAP.md)** - Development roadmap and feature implementation plan
- **[docs/FEATURES.md](docs/FEATURES.md)** - Feature requirements and implementation status
- **[docs/CODE.md](docs/CODE.md)** - Coding standards and style guide for contributors
- **[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)** - Development workflow and PR process
- **[docs/TESTING.md](docs/TESTING.md)** - Testing procedures and guidelines

---

## In Depth

### Implemented G- and M- codes

See [GCODE.md](GCODE.md) for a description of all nxt implemented G- and M- codes.

### Post-processor

nxt is designed to work with a specific gcode dialect, designed for the Millennium Machines Milo. It does not support any other gcode dialects.

The following is an example gcode style that nxt is designed to understand:

```gcode
(Exported by Fusion360)
(Post Processor: Milo v1.5 by Millennium Machines, version: Unknown)
(Output Time: Thu, 05 Oct 2023 20:03:20 GMT)

(Begin preamble)
(Pass tool details to firmware)
M4000 P2 R1.5 S"3mm Flat Endmill F=1 L=12.0 CR=0.0"
M4000 P3 R3 S"6mm Flat Endmill F=1 L=20.0 CR=0.0"

(Home before start)
G28

(Movement Configuration)
G90
G21
G94

(Probe origin corner and save in WCS 3)
G6600 W3

(Switch to WCS 3)
G56

(Enable Variable Spindle Speed Control)
M7000 P2000 V100

(TC: 3mm Flat Endmill L=12)
T2

(Start spindle and wait for it to accelerate)
M3.9 S19000


(Begin operation adaptive2d: 2D Adaptive1)
(Move to starting position in Z)
G0 Z15.0
...

(Stop spindle and wait for it to decelerate)
M5.9

(End Job)
M0
```
