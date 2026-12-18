# Documentation index

Most documentation lives in **`docs/`**. [GCODE.md](../GCODE.md) is at the repository root, and the CAM posts and helpers have their own READMEs (listed below).

## Core reference

| Doc | Audience |
|-----|----------|
| [GCODE.md](../GCODE.md) | M/G-code reference |
| [FEATURES.md](FEATURES.md) | Feature checklist / status |
| [ROADMAP.md](ROADMAP.md) | Phases and backlog |
| [CODE.md](CODE.md) | Macro / meta G-code style |
| [plugin-spec.md](plugin-spec.md) | Plugin contract |
| [RRF_REFERENCE.md](RRF_REFERENCE.md) | RRF version pin (branch `v0.7.0` → 3.7.x) |
| [VERSIONING.md](VERSIONING.md) | nxt `v0.M.0` branch ↔ RRF/DWC `3.M.x` |
| [RRF_3.7_MIGRATION.md](RRF_3.7_MIGRATION.md) | Upgrading from RRF 3.6 to 3.7 with nxt |
| [NAMING.md](NAMING.md) | Product (`nxt`), repo (`MOS-nxt`), DWC wiring |
| [RRF_LINE_LENGTH.md](RRF_LINE_LENGTH.md) | Macro line-length limits (gates: `.cursor/rules/gcode-line-length.mdc`) |
| [RRF_META_PITFALLS.md](RRF_META_PITFALLS.md) | RRF meta G-code pitfalls found while writing the probe cycles |
| [RRF_META.txt](RRF_META.txt) | RRF meta G-code and arrays quick reference |
| [OM_GLOBAL_SIZE.md](OM_GLOBAL_SIZE.md) | Object model `global` size budget |

## Machine setup and operation

| Doc | Audience |
|-----|----------|
| [TESTING.md](TESTING.md) | Live machine testing |
| [TOOLCHANGING.md](TOOLCHANGING.md) | tpre / tpost / tfree, tool library |
| [TOOLSETTING.md](TOOLSETTING.md) | Toolsetter workflow |
| [CALIBRATION.md](CALIBRATION.md) | Steps/mm, backlash and probe deflection; probe repeatability (M6523) |
| [NXT_BOARD_CONFIG.md](NXT_BOARD_CONFIG.md) | Board packs, platform profile |
| [NXT_BOARD_HOMING.md](NXT_BOARD_HOMING.md) | Homing deploy |
| [STOCK_PREPARATION.md](STOCK_PREPARATION.md) | Stock Preparation tab: facing stock without CAM (experimental) |

## CAM post-processors and helpers

| Doc | Audience |
|-----|----------|
| [Fusion post](../post-processors/fusion-360/README.md) | Installing and using `nxt.cps` |
| [FreeCAD posts](../post-processors/freecad/README.md) | Machine post and legacy post for FreeCAD |
| [FreeCAD post developer notes](../post-processors/freecad/DEVELOPMENT.md) | Working on the FreeCAD machine post |
| [MQTT.md](../post-processors/MQTT.md) | Job progress over MQTT from the posts |
| [Fusion tools → M4000](../helpers/fusion-tools-m4000/README.md) | Converting a Fusion tool library to `nxt-user-tools.g` |

## UI and plugin development

| Doc | Audience |
|-----|----------|
| [UI.md](UI.md) | Legacy MillenniumOS UI components (historical) |
| [UI_DEVELOPMENT.md](UI_DEVELOPMENT.md) | DWC plugin dev loop |
| [UI_IMPLEMENTATION.md](UI_IMPLEMENTATION.md) | UI implementation notes |
| [CONFIGURATION_UI.md](CONFIGURATION_UI.md) | DWC Configuration panel |
| [LOCAL_PLUGIN_BUILD_AND_TEST.md](LOCAL_PLUGIN_BUILD_AND_TEST.md) | Multi-plugin build |
| [PLUGIN_LOAD_TROUBLESHOOTING.md](PLUGIN_LOAD_TROUBLESHOOTING.md) | Plugin load / 404 |
| [DEVELOPMENT.md](DEVELOPMENT.md) | PR workflow |

## Build, release, and history

| Doc | Audience |
|-----|----------|
| [BUILD.md](BUILD.md) | CI build policy; legacy MOS build notes |
| [BRANCH_PORTING.md](BRANCH_PORTING.md) | Moving changes between `v0.6.0` and `v0.7.0` |
| [DWC_M292_NOWAIT.md](DWC_M292_NOWAIT.md) | Standalone `M292` hang on DWC 3.7 betas (history) |
| [DETAILS.md](DETAILS.md) | Legacy MillenniumOS reference (large; historical) |
| [PHASE3_SUMMARY.md](PHASE3_SUMMARY.md) | Historical probing phase summary |
| [future-state-plugin-template.md](future-state-plugin-template.md) | Future plugin template |
| [GEMINI.md](GEMINI.md) | Gemini notes |

## Editing policy

- Edit **`docs/<file>.md`** in this repository.
- Cursor rules (`.cursor/rules/*.mdc`) are authoritative for release gates and naming; keep linked docs in sync when rules change.
