# nxt Feature Set

This document distills the requirements for the nxt rewrite, categorizing features into Critical, Nice-to-Have, and To Be Cut. The focus is on simplicity, accuracy, and a streamlined user experience.

---

## 1. Guiding Principles

- [x] **Simplicity & Accuracy:** The primary goal is to reduce complexity wherever possible. All implementation choices must prioritize accuracy, especially in probing and calculation-heavy operations.
- [x] **Numerical Stability:** Algorithms used for calculations (e.g., probe compensation, geometric calculations) must be chosen to minimize floating-point error accumulation.
- [x] **User Input and Warnings:** For actions requiring user confirmation or input, macros use `M291` dialogs and/or the Action Confirmation widget in DWC.
---

## 2. Critical Features

These features form the core of the new nxt system and must be implemented for the system to be considered functional.

#### **Core System & Structure**
- [x] **Simplified Loading Mechanism:** Retain the `nxt.g` entrypoint and `nxt-boot.g` sanity-check structure, but simplify the internal logic.
- [x] **Global Variable System:** Keep the concept of using global variables for state management, loaded from `nxt-vars.g` and `nxt-user-vars.g`.
- [x] **Reorganized Macro Folders:** The `macro/` directory will be restructured by purpose (e.g., `macros/probing`, `macros/tooling`, `macros/spindle`) to improve clarity and maintainability.

#### **Probing Engine & Safety**
- [x] **Single-Axis Probing Core:** A fundamental probing macro (`G6512`) that *only* moves along a single specified axis (X, Y, Z, A) per command. Bore and boss probes still touch at 120° apart, through `G6513` and `G6512.1`.
- [x] **Probe Compensation:** The core probing macro will be responsible for applying compensation for:
    - [x] **Probe Tip Radius:** Applied for horizontal (X, Y) probing moves only. Bore and boss probes fit the circle to the raw touches first, then apply it along each radius (#102).
    - [x] **Probe Deflection:** Applied for **XY** probing. **Z deflection discarded for now** — Z probes use the raw trigger (no D, no tip radius).
- [x] **Probe Deflection Measurement:** The Calibration tab measures it with a 1-2-3 block on its side (`M5017`, through `G6503 S1`), together with steps/mm. See [CALIBRATION.md](CALIBRATION.md).
- [x] **Manual Deflection Input:** The UI will allow operators to manually enter their own pre-calculated deflection values.
- [x] **Protected Moves:** A critical safety feature. If the touch probe is triggered unexpectedly during a probing cycle's travel moves (`G6550`), the movement halts and the macro is aborted. Jogging isn't protected.

#### **Probe Results Management**
- [x] **Decoupled Probing:** Probing cycles will **no longer** directly set a Work Coordinate System (WCS) origin. Their sole purpose is to find a coordinate and record it.
- [x] **Probe Results Table:** A global vector (`nxtProbeResults`) holds 9 probe results (rows 0-8, `U1`-`U9`). Each entry records the axis/axes probed and the final, compensated coordinate(s).
- [x] **UI for WCS Application & Result Manipulation:** A new UI panel will display the Probe Results Table. From this panel, the user can:
    - [x] **Push to WCS:** Select a result row and apply its coordinates to a chosen WCS.
    - [x] **Merge Results:** Select a result row, run a new probe cycle for a different axis, and have the new result populate the selected row.
    - [x] **Overwrite Results:** If a new probe cycle's axis already exists in a selected row, the new value will overwrite the old one.
    - [x] **Average Results:** Select one row, then click an "average" button on another row to merge them by averaging their respective axis coordinates.

#### **Probing Cycles**
- [x] These will be re-implemented to log their results to the new Probe Results Table.
    - [x] Bore (`G6500`) - Three triangulated inward touches at 120° via `G6513` (`D1 H1` stay at dive Z); circumcenter fit
    - [x] Boss (`G6501`) - Three triangulated OD touches at 120° via `G6513` with approach clearance `C`; raise between touches; circumcenter fit
    - [x] Rectangle Pocket (`G6502`) - Probe N points on each of the 4 pocket walls from inside (default 2 per wall inset from corners, max 5; CCW perimeter) and find the centre and skew
    - [x] Rectangle Block (`G6503`) - Probe N points on each of 4 outside faces (default 2 per face inset from corners, max 5; CCW perimeter) and find the centre and skew
    - [x] Web (X/Y) (`G6504`) - Probe a block (web) in either X OR Y, and find the centre point on that axis (2 probe points total)
    - [x] Pocket (X/Y) (`G6505`) - Probe a pocket in either X OR Y, and find the centre point on that axis (2 probe points total)
    - [x] Rotation (`G6506`) - Probe 2 points along a single surface in X or Y to find the rotation of that surface against the relevant axis (2 probe points total)
    - [x] Outside Corner (`G6508`) - Probe each surface forming an assumed-90-degree outside corner (1 or 3 points a face), finding the intersection point of the two surfaces and the skew
    - [x] **New:** Inside Corner (`G6509`) - Probe each surface forming an assumed-90-degree inside corner (1 or 3 points a face), finding the intersection point of the two surfaces and the skew
    - [x] Single Surface (`G6510`) - Probe one operator-relative face (Left/Right/Front/Back/Top); Top is one Z contact, XY can multi-point with face length `S`
    - [x] Vise Corner (`G6520`) - Run a single surface Z probe to find the top of a vise corner, then probe each face over its length to find the corner point in X and Y and the skew

#### **Tool Change Logic**
- [x] **Measure on install:** Cutting tools are measured on the toolsetter in `tpost.g`, after they're installed (`nxt-ts-measure.g`). `G37` measures the tool already in the spindle.
- [x] **Relative Offset Calculation:** Mill `G10 L1` is **`-(Z_act − nxtProbeVirtualTsZ)`** vs **M5016 platen Z**. No-virtual mill-to-mill uses `oldL1 − (Z_new − Z_old)`. Missing setter Z: tpost asks for M5016 and finishes the change without setting the offset. G37.1 only when the toolsetter path is unavailable. `tfree`/`tpre` full-`G27` before M291; tpost starts `G27 Z1` and ends with a full `G27`.
- [x] **Touch Probe Handling:** Probe `tpost` **`G6511 R1 S0`** on the saved reference surface every T49 (stylus Z0). Probe stays **`G10 L1 Z0`**. Enable Probe is raise + `T` only; tpost owns G6511.

#### **UI-Driven Workflow**
- [x] **Persistent UI Screen:** A new primary screen/view in DWC dedicated to nxt, containing always-visible widgets for core status and actions.
    - [x] **Status Widget:** Every-page CNC status via DWC `registerLayout` (`NxtShell`): selected tool name, tool Z offset, WCS, spindle (direction/RPM), axes, probe/toolsetter. First load takes over the shell (`takeoverOnFirstLoad`); switch back in **Settings → Display** or `/BuiltInLayout`. (Vue 2 global `CNCContainerPanel` override is inert on DWC 3.7.)
    - [ ] **Action Confirmation Widget:** A persistent widget to replace blocking `M291` dialogs. The component exists (`ActionConfirmationWidget.vue`) but nothing shows it in v0.7.0; macros use DWC's `M291` dialogs.
- [x] **UI-Based Configuration:** A new settings panel within the UI plugin will completely replace the `G8000` configuration wizard, allowing for non-serial, direct editing of all settings. Includes directory-driven platform/board selection and **Apply platform sys files** for homing macros ([NXT_BOARD_HOMING.md](NXT_BOARD_HOMING.md)).
- [x] **UI-Driven Probing:** Probing cycles are started and configured in the DWC UI. Probing tab **Work offsets** lists live G54–G59.3 (`workplaceOffsets`), with edit / activate / probe / clear. At job start, `G6600` lists the probe cycles in dialogs instead: DWC shows a job's prompts as modal dialogs, so the Probing tab can't be used while the job waits (#148).

#### **Machine Control**
- [x] **Spindle Control:** Core macros for safe spindle start/stop with acceleration waits (`M3.9`, `M4.9`, `M5.9`). Full accel/decel seconds (floor **10 s** if unset); with ArborCTL, wait for the VFD to report stable/stopped, stop the job if the spindle can't be started, and ask for confirmation when a stop can't be confirmed. VFD Apply persists the ramp into `nxtSpindleAccelSec` / `nxtSpindleDecelSec` and the drive (`J`/`K`). Prefer these wrappers over plain `M3`/`M5` when ArborCTL is live (`arborctlDaemonEnabled` must stay true). Huanyang: `PD001=2` / `PD002=2` + power-cycle after Apply.
- [x] **Coolant Control:** Core macros for coolant control (`M7`, `M8`, `M9`, and `M7.1`).
- [x] **Coolant pulse:** Optional per-type pulsing for mist (`M7`) and flood (`M8`); defaults 5 s ON / 25 s OFF; configured in DWC Configuration.
- [x] **Enclosure fans (experimental):** Extraction fan and optional intake fan on gpOut outputs, on with mist or flood, power 0–100 %, optional spin-up before the coolant and run-on after `M9` (default 30 s); configured in DWC Configuration. Not yet tested with a real filter enclosure.
- [x] **Parking (`G27`):** A critical macro for moving the machine to a safe, known position.
- [x] **Safety Net (machine power):** Configuration flag `nxtFeatureMachinePower`, then `M80.9`/`M81.9` (or Status Activate/Deactivate) for operator-confirmed motor/VFD contactor control (ATX `M80`/`M81` when the config sets up an ATX power port, as the RRF-Configs Safety Net does; otherwise gpOut `nxtRelayID` / `M42`, P5 on a Scylla with the board pack). Neither arms while the E-stop input set in Configuration (`nxtEstopInput` / `nxtEstopPressed`, default gpIn 0 reading 1) reads pressed.

---

## 3. Nice-to-Have Features

These features add value but are not part of the initial core rewrite. They can be implemented in a later phase after the critical systems are stable.

- [x] **Drilling Canned Cycles:** `G80`, `G81`, `G73`, `G83`, plus `G82`, `G85`, `G89`, and `G98`/`G99` retract mode (see `docs/CODE.md` §8.1). LinuxCNC-oriented; absolute XY/Z only in v1.
- [x] **Variable Spindle Speed Control (VSSC):** CAM `M7000 P… V…` / `M7001`; daemon sine around programmed RPM (`nxt-run-vssc.g`). No operator override UI yet.
- [ ] **Spindle Feedback:** Use sensor input to detect when the spindle has reached target speed or stopped.
- [x] **Stock Preparation UI (experimental):** A tab on the nxt page for generating facing toolpaths to prepare raw stock. Tested on a Miley with rectangular stock; round stock hasn't been cut yet. Features include:
  - [x] Multiple pattern types: rectilinear, zigzag, and spiral
  - [x] Support for rectangular and circular stock geometries
  - [x] Configurable parameters: tool radius, stock dimensions, pattern angle, stepover/stepdown, feed rates, spindle speed, coolant
  - [x] Real-time 2D SVG plan-view preview (stock outline, rapids vs cuts); 3D preview off for plugin stability
  - [x] G-code generation with safety features (M3.9/M5.9 wrappers, parking)
  - [x] Save-as-file or run-immediately functionality
  - [ ] Future enhancement: Material-based feed/speed calculator with tool flutes and coating consideration

---

## 4. Features to Be Cut

These features and concepts from the old implementation will be explicitly removed to align with the goal of simplicity and to reduce complexity and potential sources of error.

- [x] **Dialog-Driven Probing System:** Replaced by the DWC probing UI (`WorkplaceOriginsPanel`, `ProbingCyclesPanel`, `ProbeResultsPanel`), except at job start, where `G6600` lists the probe cycles in dialogs, as MillenniumOS did (#148).
- [x] **Manual Probing (Jogging Dialogs):** Removed; operators use standard DWC jogging plus probe results / WCS push workflow.
- [x] **Multi-Axis Probing Moves:** Removed; `G6512` is strictly single-axis per command.
- [x] **G8000 Configuration Wizard:** Replaced by the Configuration panel in the nxt DWC plugin.
- [x] **Backwards Compatibility (legacy MOS runtime):** nxt does not run legacy MOS macros; optional one-shot import via `nxt-mos-import.g` maps settings into `nxt-user-vars.g`. On branch **`v0.7.0`**, RRF floor is **`3.7.*`** (`auto-major` in built `plugin.json`); DWC uses patch-level **`auto-minor`** (stamps e.g. `3.7.1`, accepts `3.7.1*` hosts; pin `v3.7.1`). See [VERSIONING.md](VERSIONING.md).