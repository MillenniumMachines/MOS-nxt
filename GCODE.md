# nxt Custom G-Code and M-Code Reference

This document provides reference documentation for custom G-codes and M-codes implemented in nxt.

## Table of Contents

- [G-codes](#g-codes)
  - [G27](#g27-parking)
  - [G37](#g37-tool-length-probe)
  - [G73 / G80–G89 / G98 / G99](#g73-g81g85-g89-g80-g98-g99-canned-drilling-cycles)
  - [G6500](#g6500-bore-probe) … [G6600](#g6600-workpiece-probing-gateway)
- [M-codes](#m-codes)
  - [M3.9 / M4.9 / M5.9](#m39-m49-m59-spindle-control)
  - [M7 / M7.1 / M8 / M9](#m7-m71-m8-m9-coolant-control)
  - [M80.9 / M81.9](#m809-m819-machine-power-control)
  - [M7000 / M7001](#m7000-m7001-variable-spindle-speed-control)
  - [M4000](#m4000-define-tool) … [M6525](#m6525-prepare-for-plugin-update)
  - [M7601](#m7601-print-wcs-details)
- [Global Variables](#global-variables)
- [Workflow Examples](#workflow-examples)

---

## G-codes

**Probe cycle entry points:** **`G65xx.1`** macros are **guided** (M291 tutorials, jog prompts) and call the modern **`G65xx`** execute cycle with **`U`** (WCS 1–9). **`G65xx`** without **`.1`** is the **silent/CAM** path: pass **`U`** and geometry params directly (no dialogs). Legacy **`.1`** execute bodies (absolute **J/K/L**, **W** as 0-based offset) are retired.

### G27: Parking

Moves the machine to a safe, known parking position. Echoes the table XY target. If **G68** is active it issues **`G69`** first (its moves are **`G53`**; see [`docs/RRF_META_PITFALLS.md`](docs/RRF_META_PITFALLS.md) §10). It keeps **`nxtJobG68Deg`**, so **tpost**, **resume.g** and the next **M5011** put **G68** back. **`stop.g`** calls **`G27`** at CAM job end but **skips** it after numbered probe cycles run inside a job (`nxtSkipJobPark`, which the cycles set only when there is a `job.file.fileName`), and when there is no job file, so leftover **G38** cannot be combined with a park toward machine 0,0. **`pause.g`** and **`cancel.g`** call **`G27 Z1`**, so a cancelled job always stops the spindle, also when RRF didn't run **`pause.g`** first (a feed hold, `M226 P0`, or an axis that isn't homed).

**`tpost`:** On a real tool change (`previousTool != current`, including first select from T-1), **`G10 L1 P{current} Z0`** before the start **`G27 Z1`**. Probe install then **`G6511 R1 S0`** (saved **`nxtTouchProbeRefPos`**, not the setter pad). After mill setter measure, **`G10 L1 Z{-(Z_act − nxtProbeVirtualTsZ)}`**, then **`nxt-user-tools-sync.g`** when **`nxtAutoPersistTools`** is true so measured offsets survive reboot. Then a **full `G27`**. Same-T does not run tpost.

**`tfree` / `tpre`:** Full **`G27`** (not `Z1`) after G38 drain and **before** Remove/Install `M291` so the table parks for a manual swap. First `T` skips tfree — tpre still full-parks.

RRF homing uses `0:/sys/homeall.g`, `homex.g`, `homey.g`, `homez.g`, and optionally `homea.g`. nxt vendors homing sources under `nxt-config/machine/<profile>/` and deploys them from the Configuration panel (not loaded at boot). **Home all** order: Z → A (if `homea.g` present) → X+Y together. See [docs/NXT_BOARD_HOMING.md](docs/NXT_BOARD_HOMING.md) for axis directions and verification.

Turns off coolant (`M9`), raises Z to its maximum, stops the spindle (`M5.9`), then moves the table to the park position (X centre, Y maximum) if X and Y are homed.

**Usage:** `G27 [Z1]`

**Parameters:**
- `Z1`: Raise Z and stop the spindle only; don't move the table XY.

---

### G37: Tool Length Probe

Measures the current tool on the toolsetter and sets its tool length offset (`G10 L1`), the same way a tool change does. Use it to re-measure the loaded tool without changing it, for example after it has slipped in the collet.

Stops the spindle and goes to Z max, moves over the setter, then probes down: a fast seek, then a slow confirm (tools wider than the pad are also touched around their rim). The offset is against the mill length datum from **M5016**: a tool longer than the datum gets a negative offset. The tool keeps its old offset until the new one is known. The tool library is saved afterwards (unless `nxtAutoPersistTools` is false).

**Usage:** `G37`

**Requirements:** toolsetter enabled and set up with **M5016**, all axes homed, a tool selected. Not for the touch probe (its datum comes from **G6511** when it's loaded), and not while a job is paused.

With the toolsetter disabled, `tpost` runs **`G37.1`** instead: you jog the new tool above the Z origin of the current WCS, it probes down to the surface (`G6512.2`), and sets the Z origin of that WCS there. `G37.1` is for tool changes only. Cancel in its prompts cancels the tool change: in a job, the job ends and `stop.g` runs, as when you cancel the tool removal or install.

---

### G73, G81–G85, G89, G80, G98, G99: Canned Drilling Cycles

Drilling and boring cycles as RRF macros (`macros/canned/`), following [LinuxCNC's canned cycles](https://linuxcnc.org/docs/html/gcode/g-code.html#gcode:g73) for XY drilling with Z as the hole axis. **Not supported:** G91 incremental hole patterns, `L` repeat, other planes (G18/G19), cutter compensation while cycling, and tapping (`G84` / `G74`). `G86`, `G76` and `G87`/`G88` are not implemented.

**Modal state:** `global.nxtCannedCycle` holds the sticky `Z`, `R`, `Q`, `F`, the series' initial Z for G98, the retract mode and the optional `P` (dwell), so later holes in a series need only X/Y. **`G80`** clears it. Switching cycle type (e.g. `G81` → `G83`) starts fresh parameters.

**Retract mode:** **`G98`**: final rapid retract to the higher of the series' start Z and `R`. **`G99`**: final retract to `R`. Default is **G98** (`global.nxtCannedRetractMode`).

**Conventions:** absolute work coordinates (**G90**); **R** must be **above** **Z**. The spindle (`global.nxtSpindleID`) must be running (`M3`/`M4`), or the cycle aborts. Chip-break clearance between pecks is 0.254 mm, as in LinuxCNC; **G73** uses short retracts, **G83** a full retract to **R**.

| Code | First block requires | Notes |
|------|----------------------|--------|
| `G81` | `Z`, `R`, `F` | Single feed to depth |
| `G73` | `Z`, `R`, `Q`, `F` | Peck, chip break |
| `G83` | `Z`, `R`, `Q`, `F` | Peck, full retract to R |
| `G82` | `Z`, `R`, `F`, `P` | Dwell `P` in seconds at the bottom |
| `G85` | `Z`, `R`, `F` | Feed out to R, then rapid clear |
| `G89` | `Z`, `R`, `F`, `P` | Dwell, then feed out to clear height |

**Pause and resume:** a pause during a cycle takes effect once the hole is finished. Each cycle ends with `M400`, and RRF holds a pause until the cycle macro returns (#78).

---

### G6500: Bore Probe

Uses **three triangulated** inward touches at **0° / 120° / 240°** via **`G6513`** (same geometry family as guided **`G6500.1`** → this execute). **`G6513 C0`** returns the raw touches, and **`nxt-probe-circle-fit.g`** fits the circle: the circumcenter of the raw touches (**A = P2−P1**, **B = P3−P1**), then the effective tip radius (tip radius minus deflection, per axis) applied along each touch's radius from that center, and the circumcenter again (three passes). So the center doesn't depend on where you start (#75). Echoes the fitted center and diameter, and aborts if the diameter is more than 25% from **`D`** (three touches always lie on one circle, so their radii can't disagree; the diameter is the check). Stays at dive Z between touches (`D1 H1` — no raise to start Z while triangulating). Repositioning during triangulation uses **`G6550`** protected moves; each radial contact uses **`G6512.1`**. No approach clearance (start inside the bore) — use accurate **`D`** + **`O`**. After the fit: **`M400`**, then raise to jog **`startZ`** with **XY pinned** (`G53 G1` current XY), **then** **`G53 G1`** to fitted circumcenter XY at that Z (not a combined diagonal, not XY at dive Z, not **`G6550`/`G38.3`**, not post-apply **`G0 X0 Y0`**). Stores the **fit** in **`nxtProbeResults`** (does **not** overwrite with post-park **`machinePosition`**). With **`U`**, applies WCS via **`M98 P"nxt-wcs-apply.g"`** from those fit XY → **work X0 Y0** at **startZ**.

**Usage:** `G6500 P|U D<diameter> L<depth> [F<speed>] [R<retries>] [O<overtravel>] [Q]`

**Parameters:**
- `P` or `U`: Result row **`P`** (0–8) **or** target WCS **`U`** (1–9) — **REQUIRED** (one of)
- `D`: Bore diameter for move planning (mm) - **REQUIRED**
- `L`: Depth to **drop** into bore before probing (mm), relative to **current machine Z at execute time**. Cycles do not park/raise before the dive — jog to start height first. - **REQUIRED**
- `F`: Optional speed override (mm/min; reserved — radial probes use the probe's `M558` speeds via **`G6512.1`**, capped at 200 / 50 mm/min (rough / fine) for the touch probe)
- `R`: Fine-touch count passed through to **`G6513`** / **`G6512.1`** (default: `global.nxtProbeInnerSampleCount`). Ignored while `global.nxtProbeMaxSampleSpreadMm` > 0 (the default): **`G6512.1`** then takes **3** fine touches that must agree pairwise
- `O`: Overtravel distance beyond expected surface (default: 2mm; reduced by tool radius when available)
- `Q`: Rotation policy for **`nxt-wcs-apply.g`** when **`U`** is used (translation only — circle has no skew)

**Results:** Stores X and Y **center** coordinates; rotation slot forced to **0** (circular feature — no skew).

> **RRF meta note:** `^` is string/array **concatenation**, not exponentiation. Probe geometry uses `dx*dx` / `pow(dx,2)` for squares. See [docs/RRF_META_PITFALLS.md](docs/RRF_META_PITFALLS.md) for dive/`startZ`, A-axis, and hit-buffer constraints.

---

### G6501: Boss Probe

Probes a circular boss from the outside with **three triangulated** OD touches at **0° / 120° / 240°** via **`G6513`** (same geometry family as **`G6501.1`**), then the same circle fit as **`G6500`** (**`nxt-probe-circle-fit.g`**, tip radius applied inward along each radius) and the same diameter check against **`D`**. Raises to jogged **start Z** between touches. Repositioning during triangulation uses **`G6550`** protected moves; each radial contact uses **`G6512.1`**. Finish matches **G6500**: **`M400`**, raise to **startZ** with XY pinned, then **`G53 G1`** to fitted center XY; **`G10`** from the **fit** (not post-park **`machinePosition`**). With **`U`**, applies WCS via **`M98 P"nxt-wcs-apply.g"`** (no post-apply **`G0`**).

**Usage:** `G6501 P|U D<diameter> L<depth> [F<speed>] [R<retries>] [C<clearance>] [O<overtravel>] [Q]`

**Parameters:**
- `P` or `U`: Result row **`P`** (0–8) **or** target WCS **`U`** (1–9) — **REQUIRED** (one of)
- `D`: Boss diameter for move planning (mm) - **REQUIRED**
- `L`: Depth to move down before probing (mm) - **REQUIRED**
- `F`: Optional speed override (mm/min; reserved — see **`G6500`**)
- `R`: Fine-touch count passed through to **`G6513`** / **`G6512.1`** (default: `global.nxtProbeInnerSampleCount`). Ignored while `global.nxtProbeMaxSampleSpreadMm` > 0 (the default): **`G6512.1`** then takes **3** fine touches that must agree pairwise
- `C`: **Approach clearance** — outside air gap before OD touch (default: **5** mm; same role as **G6503** outside clearance; tool radius is added when available)
- `O`: Overtravel distance beyond expected surface (default: 2mm; reduced by tool radius when available)
- `Q`: Rotation policy for **`nxt-wcs-apply.g`** when **`U`** is used (translation only — circle has no skew)

**Results:** Stores X and Y **center** coordinates; rotation slot forced to **0** (circular feature — no skew).

---

### G6502: Rectangle Pocket Probe

Probes all 4 walls of a rectangular pocket from inside to find the center and skew. **`N` points per wall** (default **2**: near/far with edge inset **`E`**; higher **`N`** spaces evenly between those ends, max **5**). Each approach starts **`C`** inside the expected wall, or on the centre line if the pocket is narrower than 2×`C`. Dives once at the jog point and stays at dive Z for all four walls. CCW perimeter starting at the −Y wall near −X, like **G6503**.

**Usage:** `G6502 P<index>|U<wcs> W<width> H<height> L<depth> [F] [R] [C] [O] [E] [N] [T] [Q]`

**Parameters:**
- `P`: Result table index (0-8) — required if `U` omitted
- `U`: Target WCS 1–9; stores at `P=U-1` and chains `M6520`
- `W`: Pocket width in X (mm) — **REQUIRED**
- `H`: Pocket height in Y (mm) — **REQUIRED**
- `L`: Depth to move down into the pocket before probing (mm) — **REQUIRED**
- `F`: Optional speed override (mm/min)
- `R`: Inner sample count per probe point
- `C`: Clearance inside each wall where the approach starts (default: **5** mm)
- `O`: Overtravel past the expected wall (default: 2 mm)
- `E`: Corner clearance / edge inset for the outer points (default: **10** mm); must be less than half W and half H
- `N`: Points per wall (default: **2**, range **2–5**); evenly spaced between inset ends (`N=3` is near/mid/far)
- `T`, `Q`: Skew limit and job-start **M5011** policy (via **M6520 Q**)

**Results:** Skew from one line fit through every wall's points, as **G6503**; wall means → `nxtProbeHitXY` H0–H3 → center. Center and skew go to `nxtProbeResults`; size is echoed. Raises to start Z, then parks at solved center.

---

### G6503: Rectangle Block Probe

Probes all 4 faces of a rectangular block from outside to find the center. **`N` points per face** (default **2**: near/far with edge inset **`E`**; higher **`N`** spaces evenly between those ends, max **5**). Stays at dive Z along a face; raises to start Z only between faces. CCW perimeter starting at the −Y face near −X.

**Usage:** `G6503 P<index>|U<wcs>|S1 W<width> H<height> L<depth> [F] [R] [C] [O] [E] [N] [T] [Q]`

**Parameters:**
- `P`: Result table index (0-8) — required if `U` omitted
- `U`: Target WCS 1–9; stores at `P=U-1` and chains `M6520`
- `S1`: Sizes only, for calibration (`M5017`): no result table write, no WCS; `P`/`U` not needed. Backs off at 200 mm/min after each touch, not at a rapid, so the block isn't shaken
- `W`: Block width in X (mm) — **REQUIRED**
- `H`: Block height in Y (mm) — **REQUIRED**
- `L`: Dive depth below start Z before side probes (mm) — **REQUIRED**
- `F`: Optional speed override (mm/min)
- `R`: Inner sample count per probe point
- `C`: Outside face clearance (default: **5** mm)
- `O`: Overtravel past expected face into the block (default: 2 mm)
- `E`: Corner clearance / edge inset for outer points (default: **10** mm); must be less than half W and half H
- `N`: Points per face (default: **2**, range **2–5**); evenly spaced between inset ends (`N=3` is near/mid/far)
- `T`, `Q`: Skew limit and job-start **M5011** policy (via **M6520 Q**)

**Results:** Skew from one line fit through every face's points; face means → `nxtProbeHitXY` H0–H3 → center. Center and skew go to `nxtProbeResults` (not with `S1`); the size is echoed and stored in `global.nxtProbeBlockSize = {width, height}`, square to the fitted faces. Parks at solved center.

---

### G6504: Web Probe (X/Y)

Probes a web (block) from both sides in X or Y to find its center on that axis.

**Usage:** `G6504 P<index>|U<wcs> N<axis> W<width> L<depth> [F] [R] [C] [O] [Q]`

**Parameters:**
- `P`: Result table index (0-8) — required if `U` omitted
- `U`: Target WCS 1–9; stores at `P=U-1` and chains `M6520` for the probed axis only
- `N`: Axis to probe (0=X, 1=Y) - **REQUIRED**
- `W`: Web width on that axis (mm) - **REQUIRED**
- `L`: Depth to move down before probing (mm) - **REQUIRED**
- `F`: Optional speed override (mm/min)
- `R`: Inner sample count per probe point
- `C`: Clearance outside each face where the approach starts (default: 5 mm)
- `O`: Overtravel past the expected face (default: 2 mm)
- `Q`: Job-start **M5011** policy (via **M6520 Q**)

**Results:** Stores the center on the probed axis; the other axis keeps its value (0 in a new slot), and rotation is 0. With `U`, only the probed axis of the WCS is set, so an origin probed earlier on the other axis is kept.

---

### G6505: Pocket Probe (X/Y)

Probes a pocket or slot from inside in X or Y to find its center on that axis. Start roughly centered.

**Usage:** `G6505 P<index>|U<wcs> N<axis> W<width> L<depth> [F] [R] [C] [O] [Q]`

**Parameters:**
- `P`: Result table index (0-8) — required if `U` omitted
- `U`: Target WCS 1–9; stores at `P=U-1` and chains `M6520` for the probed axis only
- `N`: Axis to probe (0=X, 1=Y) - **REQUIRED**
- `W`: Pocket width on that axis (mm) - **REQUIRED**
- `L`: Depth to move down into the pocket (mm) - **REQUIRED**
- `F`: Optional speed override (mm/min)
- `R`: Inner sample count per probe point
- `C`: Clearance inside each wall where the approach starts (default: 2 mm)
- `O`: Overtravel past the expected wall (default: 2 mm)
- `Q`: Job-start **M5011** policy (via **M6520 Q**)

**Results:** As **G6504**: the center on the probed axis, rotation 0, and with `U` only that axis of the WCS is set.

---

### G6506: Rotation Probe

Probes 2 points `S` mm apart along a straight edge to find its angle to machine X. Start with the stylus above the edge, midway between the two points (each approach starts `O` + 1 mm off the edge). Stores the edge **midpoint** as the XY anchor. Finish: **`G6550 Z{startZ}`** (XY pinned) **then** **`G6550`** to midpoint XY, then **`M6520`** when **`U`** is set. Do not leave the stylus on the last hit.

**Usage:** `G6506 P<index>|U<wcs> N<axis> D<dir> S<spacing> L<depth> [F] [R] [O] [T] [Q]`

**Parameters:**
- `P`: Result table index (0-8) — required if `U` omitted
- `U`: Target WCS 1–9; stores at `P=U-1` and chains `M6520`
- `N`: Edge direction - **REQUIRED**: 0 = edge along X (probes in Y), 1 = edge along Y (probes in X)
- `D`: Approach side - **REQUIRED**: 1 = the stylus starts on the + side of the edge and probes toward −, 0 = the mirror
- `S`: Spacing between the two probe points along the edge (mm) - **REQUIRED**
- `L`: Depth to move down before probing (mm) - **REQUIRED**
- `F`: Optional speed override (mm/min)
- `R`: Inner sample count per probe point
- `O`: Overtravel past the expected edge (default: 2 mm)
- `T`, `Q`: Skew limit (default `nxtProbeMaxSkewDeg`) and job-start **M5011** policy (via **M6520 Q**)

**Results:** Stores the edge midpoint and its angle in degrees in the probe results table.

---

### G6508: Outside Corner Probe

Probes an outside corner with **adaptive multi-point** faces. Operator supplies the part's lengths along X (**`H`**) and Y (**`I`**), away from the corner. Each face is sampled **near → mid → far along the face, away from the corner**. Positioning is **XY then Z** (never simultaneous XYZ). After the X-face, Z raises to jog start height; the Y-face uses **flipped** `dirX`/`dirY` (same as **G6508.1**) so **`E`** is along X and **`C`** is off the Y-wall. Point count is **3** when face length ≥ **2 × tip diameter** (`2 × nxtProbeTipRadius`) and span allows end insets **`E`**; otherwise **1** point at **`E`**. Line-fit + intersection → corner XY and skew **θ** (stored for **M5011** job-start **G68** when **`U`**). **`C`** defaults to **5** mm. Finish: **`M400`**, raise to jog **startZ** with **XY pinned** (`G53 G1`), then **`G53 G1`** to the fitted corner XY at that Z (not **`G6550`/`G38.3`**, not work **`G0 X0 Y0`**). With **`U`**, applies WCS via **`M98 P"nxt-wcs-apply.g"`** (no post-apply **`G0`**). Without **`U`**, already parked at the corner. Never work **Z0**.

**Usage:** `G6508 P|U N<corner> L<depth> H<lengthX> I<lengthY> [X] [Y] [F] [R] [C] [O] [E] [Q]`

**Parameters:**
- `P` or `U`: Result row **`P`** **or** WCS **`U`** (1–9) — **REQUIRED** (one of)
- `N`: Corner index — **REQUIRED** — `0` Front Left, `1` Front Right, `2` Back Right, `3` Back Left
- `L`: Depth to move down before probing (mm) - **REQUIRED**
- `H`: Part length along X (front/back edge), away from corner (mm) — **REQUIRED**
- `I`: Part length along Y (left/right edge), away from corner (mm) — **REQUIRED**
- `X`, `Y`: Optional absolute probe targets (override N-derived targets)
- `F`: Optional speed override (mm/min)
- `R`: Number of retries for averaging
- `C`: Approach clearance — air gap from the face being probed before Z dive (default: **5** mm)
- `O`: Overtravel toward faces (default: 10mm)
- `E`: Corner offset — along-face inset for first/last samples (default: `global.nxtCornerOffset`, **5** mm)
- `Q`: Job-start **M5011** policy when **`U`** is used (via **nxt-wcs-apply Q**)

**Results:** Stores X/Y corner and rotation slot **θ** (0 when both faces are 1-pt). Sets `nxtWPCnrNum[slot]` when present.

---

### G6509: Inside Corner Probe

Same adaptive multi-point / line-fit behavior as **G6508**, with pocket-air dirs on the first face then the **same relative flip** for the Y-face (`E` along X, `C` off Y). Positioning is **XY then Z**. **`C`** defaults to **5** mm. Finish matches **G6508**: **`G53 G1`** raise to **startZ** with XY pinned, then **`G53 G1`** to the fitted corner; **`U`** applies via **`nxt-wcs-apply.g`** (no **`G0`**). Never work **Z0**.

**Usage:** `G6509 P|U N<corner> L<depth> H<lengthX> I<lengthY> [X] [Y] [F] [R] [C] [O] [E] [Q]`

**Parameters:**
- `P` or `U`: Result row **`P`** **or** WCS **`U`** (1–9) — **REQUIRED** (one of)
- `N`: Corner index 0–3 — **REQUIRED** (same names as **G6508**)
- `L`: Depth to move down into corner (mm) - **REQUIRED**
- `H`: Part length along X (front/back edge), away from corner (mm) — **REQUIRED**
- `I`: Part length along Y (left/right edge), away from corner (mm) — **REQUIRED**
- `X`, `Y`: Optional absolute probe targets (override N-derived targets)
- `F`: Optional speed override (mm/min)
- `R`: Number of retries for averaging
- `C`: Approach clearance — pocket air gap from the wall before Z dive (default: **5** mm)
- `O`: Overtravel into walls (default: 10mm)
- `E`: Corner offset — along-wall inset for first/last samples (default: `global.nxtCornerOffset`, **5** mm)
- `Q`: Job-start **M5011** policy when **`U`** is used (via **nxt-wcs-apply Q**)

**Results:** Stores X/Y corner and rotation slot **θ**. Sets `nxtWPCnrNum[slot]` when present.

---

### G6510: Single Surface Probe

Probes one workpiece face relative to an operator at the **front** of the mill (**−Y** toward the operator, **+X** to the right). **Top** is a **single** G6512 contact (**multi-point Z averaging is deferred**). **Left/Right/Front/Back** with **`S`** (face length along the face) use the same adaptive 1/3-pt helper centered on the jog station; omit **`S`** for a single contact. Travel **`O`** is from the jogged pose toward that face after **`M5000`**. Optional **`L`** dives XY from jog Z (ignored for Top). Finish: **return to jog start** with protected moves (edges: a single contact goes straight back along its probe line, then raises to **startZ** when **`L`** was used; a face line (**`S`**) with **`L`** raises to **startZ** first, then goes back to the start XY, so it doesn't cross ground the cycle didn't probe at depth; Top/A: raise to **startZ**). With **`U`**, applies via **`M98 P"nxt-wcs-apply.g"`** on the resolved axis (**X1** / **Y1** / **Z1**, or **A1** when `probeAxis` is 3) — **no post-apply travel** (avoids parking into the probed face).

**Usage:** `G6510 P|U N[0-4] [O] [S] [E] [L] [F] [R] [Q]`

**Legacy:** `G6510 P|U X|Y|Z [S] [E] [F] [R] [Q]` — exactly one absolute machine target. Do not mix **`N`** with **`X|Y|Z`**.

**Parameters:**
- `P`: Result table index (0-8), or **`U`** 1–9 (store at `U−1` and apply that WCS)
- `N`: Face — **REQUIRED** unless using legacy **`X|Y|Z`** — `0` Left (+X), `1` Right (−X), `2` Front (+Y), `3` Back (−Y), `4` Top (−Z)
- `O`: Travel toward that face from the current jog (mm). Default **5**. Must be positive when **`N`** is used.
- `L`: Optional XY dive depth below jog Z (ignored for Top)
- `X|Y|Z`: Legacy absolute machine target on exactly one axis (alternative to **`N`+`O`**)
- `S`: Face length along the face (XY only). When set: 3 pts if length ≥ 2× tip diameter; else 1. **Not used for Top.**
- `E`: End inset for multi-point X/Y (default: `nxtCornerOffset` / 5 mm)
- `F`: Optional speed override (mm/min)
- `R`: Number of retries for averaging
- `Q`: Job-start **M5011** policy when **`U`** is used (via **nxt-wcs-apply Q**)

**Results:** Stores coordinate on the probed axis; X/Y multi-point may also store diagnostic **θ**.

---

### G6511: Reference Surface Probe

**`tpost`** after every probe install: **`G6511 R1 S0`** at saved **`nxtTouchProbeRefPos`** (reference surface, not the toolsetter pad). Enable Probe is raise + `T{probe}` only; tpost owns G6511.

CAM preamble without **`R1`:** **No-op when `nxtProbeVirtualTsZ` is already set**. `R1` overwrites mill datum with `meanZ − nxtDeltaMachine`.

**Does not** jog-confirm over the reference — location is established in Calibration's step 0 (`M5016`) + Save.

**Usage:** `G6511 [R1] [S0]`

**Parameters:**
- `R1`: Force re-probe of the saved reference surface (required from tpost; CAM skip-if-virtual without it)
- `S0`: Non-standalone — do not switch to probe tool

**Requirements:** `nxtTouchProbeRefPos`, `nxtDeltaMachine` configured in DWC.

**Speeds:** Fast find capped at **200 mm/min**, slow validate at **50 mm/min** (configured probe speeds clamped down to these maxima).

**Motion:** `G53 Z0` → **`nxtTouchProbeRefPos` XY** → drop to **Z max** → **fast** `G6512` toward **`refZ − travel`** (`nxtToolSetterProbeTravelMm`, default **80** mm) → **short slow** validate (target ≈ fastHit − 2 mm) → mean → `nxtLastProbeResult`. Aborts if leftover Z toward min is **less than 5 mm** after clamp. Does **not** retarget to platen/pad `Z_act − 8` when `nxtToolSetterV2` is on.

Mill **paper-touch** Z from Calibration's step 0 (`M5016` V1) is geometry for `nxtDeltaMachine`, not a probe hit. Fast-find travel must overshoot that Z so a shorter probe still triggers.

Temporarily zeros Z deflection during hits, then restores.

**Results (R1 or first run with virtual unset):** Sets `global.nxtRefSurfaceProbed`, `global.nxtLastProbeResult`, **`global.nxtProbeVirtualTsZ`** (`meanZ − nxtDeltaMachine`), session mill cache under the probe index, and rewrites **`0:/sys/nxt-probe-virtual.g`**. Successful **`M5016`** runs **`nxt-probe-virtual-sync.g`** once it has the datum, which writes the virtual and the toolsetter datum (`nxtDeltaMachine`, `nxtToolSetterPos`, `nxtTouchProbeRefPos`) to `nxt-probe-virtual.g`. `nxt.g` loads that file after `nxt-user-vars.g` (both times), so the datum survives a restart without a Configuration Save. Geometry Save sets the live datum to the saved values and runs the same sync; missing live OM is not a change. Explicit invalidate: **`nxt-probe-virtual-clear.g`**.

---

### G6512: Single-Axis Probing (Core)

Low-level single-axis probe move with compensation and averaging. Used by all probing cycles. Callers must pass **exactly one** of `X|Y|Z|A` (position with `G6550`/`G0` first). Enforced by `node dist/check-g6512-axis-contract.mjs`.

**Compensation** (touch probe only — when `I == global.nxtTouchProbeID`; toolsetter IDs skip tip/deflection):
- `global.nxtProbeDeflection = {X,Y,Z}` positive magnitudes (mm). Legacy scalar / `{X,Y}` still load (`Z` falls back to `X`).
- Approach direction `dir = sign(target − start)`.
- **X/Y surface:** `result = trigger + dir × (tipRadius − deflection)`
- **Z surface contact:** `result = trigger` (**no** deflection, **no** tip radius — Z D discarded for now)
- **A:** no linear tip/deflection compensation

**Limits:** `M6515` checks **only the probed axis** target (held axes are not pre-checked). After each **linear** touch (X/Y/Z), post-trigger **backoff** (`diveHeights`) is rapid **`G53 G0`**, or **`G53 G1`** at **`B`** mm/min when `B` is given (all axes pinned, **`M400`** first) and **clamped** into that axis soft `min`/`max` so a Z probe near Z max (often `0`) does not command outside machine limits. **A** (rotary) skips backoff — `diveHeights` are millimetres, not degrees. XYZ backoffs still pin current A.

**Speeds (touch probe):** Fast/slow clamped to **≤200 / ≤50** mm/min (same caps as G6511), regardless of M558 or `F` override. Toolsetter IDs are not clamped here.

**Repeatability:** Defaults are **`macros/system/nxt-vars.g`** (`nxtProbeInnerSampleCount`, **`nxtProbeMaxSampleSpreadMm`** default **0.0075** mm, **`nxtProbeSampleOuterRetries`**). Override via **`0:/sys/nxt-user-overrides.g`** (loaded **last** in **`nxt.g`**; see **`nxt-user-overrides.g.example`**). When **`nxtProbeMaxSampleSpreadMm` > 0**, **`G6512`** runs **3** counted touches (plus a locating touch first when that touch runs faster, see below; **`R`** is ignored), **`echo`s** each compensated value, and requires **both** consecutive pairs (1–2 and 2–3) to be within the limit. On failure it **`echo`s** the pair delta and over-limit amount, then repeats the 3-touch set up to **`1 + nxtProbeSampleOuterRetries`** cycles. On success it averages the three values into **`nxtLastProbeResult`**. Set **`nxtProbeMaxSampleSpreadMm`** to **0** to disable (honors **`R`** / **`nxtProbeInnerSampleCount`**, no pair checks).

**Fast first touch:** Without **`F`**, when the first touch runs faster than the rest (rough feed above the fine feed after the touch-probe caps), it only finds the surface. It is **`echo`ed** as `G6512: locate axis … (not averaged)` and is not pair-checked, averaged or recorded as an **`H`** hit. Then **3** fine touches are checked and averaged (with the limit at **0**, **`R`** fine touches are averaged), and retries repeat the fine touches only. With **`F`**, every touch counts as before, so touch-probe calls with an explicit **`F`** above 50 mm/min still average a faster first touch (the caps lower the fine feed to 50). **Measure the deflection again after updating** (Calibration, the 1-2-3 block in position 1): deflection measured with the fast touch in the average is biased.

**`G6512.1`** (used by **`G6513`** for **`G6500`**/**`G6501`**) applies the same pair rule to fine touches only: a fast touch finds the surface and is discarded, then **3** fine touches are compared pair by pair (3D distance) with the same retries, and on failure it returns to the start point, parks Z (**`G27 Z1`**), clears the leftover G38 move (**`nxt-g38-cancel.g`**) and aborts. Each set also **`echo`s** the mean and standard deviation of its fine touches on the probed axes, for information only. **`M558 A`**/**`S`** no longer set the touch count or stop sampling early (`S` only marks an **`E0`** touch that reached the target as not triggered).

**Usage:** `G6512 [X<pos>|Y<pos>|Z<pos>|A<pos>] I<probeID> [F<speed>] [R<retries>] [H<hit>] [B<feed>]`

**Parameters:**
- `X|Y|Z|A`: Exactly ONE axis parameter must be provided - **REQUIRED**
- `I`: Probe ID (e.g., touch probe or tool setter) - **REQUIRED**
- `F`: Optional speed override (mm/min)
- `R`: Inner sample count for averaging (default: `global.nxtProbeInnerSampleCount`)
- `H`: Optional hit index 0..3 for `(X,Y)` into `global.nxtProbeHitXY`
- `B`: Optional back-off feed (mm/min) after each touch, instead of the rapid

**Results:** Stores compensated result in `global.nxtLastProbeResult`.

**Note:** After the direction-signed deflection fix, measure the deflection again (Calibration, the 1-2-3 block in position 1) — older stored deflections are not portable.

---

### G6520: Vise Corner Probe

Jog the probe over the top of the part near the corner, within **`C`** of both edges and less than **`C`** above the top. Runs a **single** Z probe straight down from there for the vise top (multi-point Z deferred), then outside-corner X/Y faces, each sampled over its full length from the jog position, at **`E`**, half the length and the length minus **`E`**, as in MillenniumOS (so **`H`** and **`I`** must exceed **`E`**; jog within **`E`** of the corner, or the far point can land past the far end), with the same adaptive **H/I** multi-point / line-fit as **G6508** (including **flipped dirs** on the Y-face). Positioning is **XY then Z**; Z raises to jog start height between faces. **`C`** defaults to **5** mm. Probe id is always **`global.nxtTouchProbeID`** (**`I`** is the length along Y). Finish matches **G6508**: **`G53 G1`** to **corner XY at jog start Z** (never work **Z0** / probed top). With **`U`**, **`nxt-wcs-apply.g`** with **X1 Y1 Z1** (no **`G0`**).

**Usage:** `G6520 P|U N<corner> L<depth> H<lengthX> I<lengthY> [X] [Y] [F] [R] [C] [O] [E] [Q]`

**Parameters:**
- `P` or `U`: Result row **`P`** **or** WCS **`U`** (1–9) — **REQUIRED** (one of)
- `N`: Corner index 0–3 — **REQUIRED** (same names as **G6508**)
- `L`: Depth below the top surface for the side probes; must be more than the probe tip radius - **REQUIRED**
- `H`: Part length along X (front/back edge) (mm) — **REQUIRED**
- `I`: Part length along Y (left/right edge) (mm) — **REQUIRED**
- `X`, `Y`: Optional absolute probe targets (override N-derived targets)
- `F`: Optional speed override (mm/min)
- `R`: Number of retries for averaging
- `C`: Approach clearance — air gap from the face being probed, and the most the start may be above the top (default: **5** mm)
- `O`: Overtravel toward faces, and past the top for the top search, which goes down **`C` + `O`** (default: 2mm)
- `E`: Corner offset — inset from the corner for the face samples (default: `global.nxtCornerOffset`, **5** mm)
- `Q`: Job-start **M5011** policy when **`U`** is used (via **nxt-wcs-apply Q**)

**Results:** Stores X, Y, Z and rotation slot **θ**. Sets `nxtWPCnrNum[slot]` when present.

---

### G6550: Protected Move

Performs a protected move with probe-aware safety checks. If a touch probe is triggered unexpectedly during movement, the move is aborted immediately.

If the stylus is **already triggered** when `G6550` starts (non–Z-only raise), it first **`G1` toward the commanded target** by up to the probe dive-height (clear/retract). It must **never** step away from the target while triggered — that drove into the bore wall after a hit. Post-touch backoff in **`G6512.1`** is rapid **`G53 G0`**, not **`G6550`**. Triangulation station travel still uses **`G6550`**.

A clear **+Z-only** retract is unprotected **`G53 G1`** with **current XY (and A) pinned** from the M5000 snapshot. Never emit Z-only after a **`G38`** — omit-XY can resume a leftover interpolator toward the last wall (bore rim after G6500).

**Usage:** `G6550 [X<pos>] [Y<pos>] [Z<pos>] [A<pos>] [I<probeID>] [F<speed>]`

**Parameters:**
- `X|Y|Z|A`: Target coordinates (any combination allowed)
- `I`: Probe ID to monitor (default: touch probe)
- `F`: Optional speed override (mm/min)

---

### G6600: Workpiece Probing Gateway

Emitted by the Fusion and FreeCAD post-processors in the job preamble and on WCS changes. Stops the job so the operator can probe the WCS origin. DWC shows its prompts as modal dialogs, so the Probing Cycles panel can't be used while a job waits here: G6600 runs the probing itself.

**Usage:** `G6600 [W<0..8>]`

**Parameters:**
- `W`: 0-indexed work offset (`W0` = G54). Omitted = current WCS after `G55`/`G56` switch (`move.motionSystems[0].workplaceNumber` on RRF 3.7+).

**Already-set origins:** Reads live `move.axes[].workplaceOffsets` for that WCS. If X, Y, and Z are present and not all near `0,0,0`, prompts **Use existing / Reprobe / Cancel** (no tip wait). **Use existing** keeps `G10 L2` and continues the job.

**Probe cycles:** With **Reprobe**, or when the WCS has no origin yet, G6600 lists the probe cycles, as MillenniumOS did: **Vise corner**, **Rectangle block**, **Rectangle pocket**, **Bore**, **Boss**, **Web**, **Pocket**, **Outside corner**, **Single surface**, then **Skip** and **Cancel**. The chosen cycle runs on that WCS: the guided macro (`G6503.1`, `G6502.1`, `G6500.1`, `G6501.1`, `G6504.1`, `G6505.1`, `G6508.1`, `G6510.1`) with `W`, or for **Vise corner** the jog prompt and `G6520` below. The list then comes back with the WCS's new origin and **Done** in place of **Skip**, so X/Y and Z can come from different cycles (for example **Rectangle block**, then **Single surface** on the top). **Skip** continues with the WCS as it is; **Cancel** stops the job.

**Requirements:** Touch probe enabled. `nxt-probe-tool-ready.g` runs before each cycle (not before Skip / Use existing). Tip trigger wait stays in **`tpre`** on probe install.

**Vise corner:** Jog the probe over the top of the part, just inside the corner, then pick the corner and enter the face lengths, the probe distance and the side depth. Runs native **G6520** with **N** (corner), **H** / **I** (face lengths; defaults from `nxtWPDims` or 100 mm), **C** (probe distance; default `nxtClearance`, 10 mm), **O** `nxtOvertravel` and **L** (side depth; default `nxtOvertravel`, 2 mm, as in `G6520.1`). The top is probed straight down from the jog point, searching **C** + **O**; the sides are probed **L** below that top, starting **C** out from the jog point.

---

## M-codes

### M3.9, M4.9, M5.9: Spindle Control

Safe spindle start/stop with acceleration waits.

**Usage:**
- `M3.9 S<rpm>` - Start spindle clockwise
- `M4.9 S<rpm>` - Start spindle counter-clockwise
- `M5.9` - Stop spindle

**Dwell:** `M3.9` / `M4.9` wait the **full** `nxtSpindleAccelSec` (or `nxtSpindleDecelSec` when slowing). `M5.9` waits the **full** `nxtSpindleDecelSec`. If that global is **unset or ≤0**, wait **10 s**. Boot default in `nxt-vars.g` is **10** for both accel and decel. Timeout matches the static ramp seconds ArborCTL **VFD Apply** pushes to the drive (`J`/`K`) and mirrors into `nxtSpindleAccelSec` / `nxtSpindleDecelSec` (`arborctl-user-vars.g` and `nxt-user-vars.g`; do not persist `= null`). With ArborCTL (a VFD set up for the spindle), only ArborCTL's daemon talks to the VFD and the macros wait on `arborVFDStatus`: `M3.9`/`M4.9` until `stable` (`[4]`), `M5.9` until not running (`[0]`). They take the ramp times from ArborCTL (`arborWizardRamp`, which ArborCTL writes to the VFD) in place of `nxtSpindleAccelSec` / `nxtSpindleDecelSec`. Only a reading from 3 daemon passes after the command counts (`nxt-daemon.g` counts them in `nxtDaemonPasses`): on a busy machine a pass can take longer than the ramp, so they wait past the ramp time for it, up to 20 s more. Past the decel time, `M5.9` keeps waiting while the VFD's output frequency (`[2]`) is still falling, up to 3 times that time, and echoes that the decel time may be too short. Past the accel time (decel when slowing), `M3.9`/`M4.9` keep waiting while the VFD's reported RPM (`[3]`) is still changing, up to 3 times that time or 30 s, whichever is longer, and echo that the time may be too short. `M3.9`/`M4.9` stop the job (`M5`, then `abort`) if ArborCTL can't control the VFD (not loaded, nxt's or ArborCTL's daemon paused, not connected, or `arborVFDCommLost`), or if the VFD doesn't report running by the timeout, or ArborCTL hasn't read it by then. Running, but no longer getting to speed, continues with a warning. `M5.9` shows a message that waits for OK (`M291 S2`) when it can't confirm the stop (no reply, no reading after the stop, or still running once the frequency stops falling or at 3 times the decel time); from the daemon, trigger or autopause channels it only echoes. Without ArborCTL, use a timed `G4`. `D` overrides the wait. Hold-to-measure on Configuration is the non-VFD path; when ArborCTL is live those fields are owned by the VFD tab.

---

### M7000, M7001: Variable Spindle Speed Control

CAM-driven VSSC. The daemon slowly varies commanded spindle RPM around the programmed speed (sine over period `P`, peak/trough **half** of variance `V`) so resonances cannot build. Fusion/FreeCAD posts emit these by default.

**Usage:**
- `M7000 P<period-ms> V<variance-rpm>` — enable (period must be a multiple of `nxtDaemonInterval`, default **250** ms)
- `M7001` — disable and restore the last programmed base RPM

The speed is set with `M568 F`, so it changes only while a tool is selected; with no tool selected, the spindle runs at the speed you set. When a job turns it on, it ends with that job: `cancel.g` and `stop.g` send `M7001`, and if the job ends another way (an `abort` in a macro), the daemon turns it off on its next tick. Turned on from the console, it stays on until `M7001` or a restart.

**Runtime globals** (session only; not written to `nxt-user-vars.g`): `nxtVSEnabled`, `nxtVSP`, `nxtVSV`, `nxtVSPS`, `nxtVSPT`, `nxtVSJob` (true when a job turned it on). The tick runs from `nxt-daemon.g` → `nxt-run-vssc.g`. ArborCTL follows `spindles[].active` on the next poll; there is no Configuration UI toggle in this pass.

---

### M7, M7.1, M8, M9: Coolant Control

**Usage:**
- `M7` - Mist coolant on (air blast steady; mist pin steady or pulsed per Configuration)
- `M7.1` - Air blast on
- `M8` - Flood coolant on (steady or pulsed per Configuration)
- `M9` - All coolant off (stops pulsing). `M9 R1` restores state saved on pause.

**Coolant pulse (optional):** When enabled in DWC Configuration for mist and/or flood, `M7`/`M8` cycle the relevant output using `global.nxtCoolantPulseOnSec` (default **5** s) and `global.nxtCoolantPulseOffSec` (default **25** s). Mist pulsing keeps air blast on continuously. Mixed mode is supported (e.g. steady mist + pulsed flood). Requires the nxt daemon loop (`global.nxtDaemonEnabled`, `global.nxtDaemonInterval`).

**Related globals:** `nxtCoolantMistPulseEnabled`, `nxtCoolantFloodPulseEnabled`, `nxtCoolantPulseOnSec`, `nxtCoolantPulseOffSec` (persisted in `nxt-user-vars.g`); runtime flags `nxtCoolantMistRequested`, `nxtCoolantFloodRequested`, `nxtCoolantPulseActive`.

**Enclosure fans (optional, experimental):** An extraction fan, and optionally a fresh-air intake fan, run while mist (`M7`) or flood (`M8`) is on, steady even when the coolant pulses. Air blast alone (`M7.1`) does not start them. Each runs at its power setting (0–100 %, sent as `M42 P{id} S{power/100}`). If the fans were off, `M7`/`M8` wait the spin-up time before the coolant starts. After `M9` the fans run on for the run-on time (default **30** s), then the daemon switches them off, so they stay on between operations and clear the enclosure after the job. Pause (`G27` → `M9`) starts the run-on; `M9 R1` on resume brings the fans back. Set in DWC Configuration → Outputs: Coolant and Fans; [`nxt-coolant-fans.g`](macros/coolant/nxt-coolant-fans.g). Not yet tested with a real filter enclosure.

**Enclosure fan globals:** `nxtExtractFanID`, `nxtExtractFanPower`, `nxtIntakeFanID`, `nxtIntakeFanPower`, `nxtExtractLeadSec`, `nxtExtractRunOnSec` (declared in `nxt-user-vars.g` only when an extraction fan is set); runtime `nxtExtractOffAt` (`state.upTime` when the run-on ends, 0 = none).

---

### M80.9, M81.9: Machine Power Control

Safe, operator-confirmed motor/VFD contactor control. **Requires** `global.nxtFeatureMachinePower` (Configuration → Machine Power). The relay is RRF's ATX power port when the config sets one up, as the RRF-Configs Safety Net `estop.g` does (`M81 C"relayctr"`): arm/disarm is `M80` / `M81`, OM `state.atxPower`. Otherwise it's gpOut `nxtRelayID`, as the board pack creates on a Scylla (**P5** on **PD_5**, [`gpio.g`](macros/nxt-config/board/scylla1_0_h723/gpio.g)), if that port exists: `M42 P{id} S1` / `S0`, OM `state.gpOut[].pwm` ([#170](https://github.com/MillenniumMachines/MOS-nxt/issues/170)). `M80.9` is a no-op when the feature is off; `M81.9` still drops power.

**Usage:**
- `M80.9` - Power on (with confirmation). Refuses while the E-stop is pressed: gpIn `nxtEstopInput` reads `nxtEstopPressed` (Configuration → Machine Power; default gpIn 0 reading 1, as `nxt-estop.g.example`; -1 for none). Warns and still arms when that gpIn isn't set up ([#180](https://github.com/MillenniumMachines/MOS-nxt/issues/180)).
- `M81.9` - Power off (with confirmation)

---

### M4000: Define Tool

Registers a tool in RRF (`M563`) and stores CAM metadata in `global.nxtTT` (radius, optional probe deflection, flute count/length). Used by CAM preamble and DWC Tool Library.

**Usage:** `M4000 P<index> R<radius> S"description" [I<spindle>] [X] [Y] [F] [L] [C] [B] [K1]`

**Parameters:**
- `P`: Tool index (0 … `limits.tools−1`) — **required**
- `R`: Cutter radius (mm) — **required**
- `S`: Description string — **required**
- `I`: Spindle ID (default `global.nxtSpindleID`)
- `X`, `Y`: Touch-probe deflection (mm) for probe tools
- `F`: Flute count; `L`: Flute length (mm)
- `C`, `B`: Tool-changer and tool-setter capable flags (0 or 1, default 1), kept in `nxtTT` for the Tool Library and the optional ATC pack
- `K1`: Required to write the touch-probe slot (`nxtProbeToolID`); also skips the redefine prompt and the SD write

When `global.nxtAutoPersistTools` is true, rewrites `0:/sys/nxt-user-tools.g` via `nxt-user-tools-sync.g` (also after a successful measured `G10 L1` in `tpost`).

**Redefining the loaded tool:** if `P` is the tool in the spindle and the definition differs, `M4000` asks before changing it. CAM numbers tools per job, so the number may now mean a different cutter, and RRF runs no tool-change macros when the loaded tool is selected again.
- **Change cutter** runs `T-1 P1` (tfree parks and asks for the tool to be removed). The job's next `T` for that number is then a full tool change, with an install prompt and a measure. If the removal is cancelled, the cutter stays selected and `M4000` stops.
- **Same cutter** renames it and keeps its measured length.
- **Cancel** aborts.

Library loads (`nxt-user-tools.g`) and `K1` probe-slot writes don't prompt, and they leave the loaded tool selected and unchanged. The one exception: a `K1` write with the same name updates the loaded probe's radius and deflection in the tool table, so a deflection calibrated with the probe loaded reaches the bore and boss cycles (`G6513` runs `nxt-probe-tool-sync.g` before it uses them).

---

### M4001: Remove Tool

Removes tool index `P` from RRF and clears its `nxtTT` row.

**Usage:** `M4001 P<index>`

---

### M4005: Post-Processor Version Check

Soft-compares CAM post `V"…"` to `global.nxtVersion` on **major.minor line only** (leading `v`, patch, and `-beta`/`-rc` suffixes ignored), then runs **`M4006`**.

**Usage:** `M4005 V"<version>"`

**Examples:**
- `M4005 V"v0.7.0"` on firmware `v0.7.0-beta.1` — OK (same `0.7` line)
- `M4005 V"v0.7.0-rc1"` on firmware `v0.7.1` — OK
- `M4005 V"v0.6.0"` on firmware `v0.7.0` — abort (cross-line)

---

### M4006: Require Touch-Probe Deflection

When `nxtFeatureTouchProbe` is true, aborts unless `nxtProbeDeflection` is a non-zero `{X,Y,Z}` vector (factory `{0,0,0}` / unset = not calibrated). Invoked from `M4005` so CAM jobs cannot start without a measured deflection (Calibration, the 1-2-3 block in position 1).

If `nxtProbeDeflectionBasis` is set and X or Y steps/mm differ from it by more than 0.01%, or backlash by more than 0.002 mm, it echoes a warning that the deflection is out of date. The job still starts.

**Usage:** `M4006` (usually via `M4005`)

---

### M5011: Apply Rotation Compensation (job start)

Applies **G68** from the last probed skew stored in **`global.nxtWPDeg`**, according to **`global.nxtG68Policy`** (armed by **M6520** / **nxt-wcs-apply** **Q**). Fusion and FreeCAD posts emit **M5011** on WCS change. **G68 runs only while a gcode job file is running** (`job.file.fileName`). Console **M5011** after probing **G69**s and echoes stored skew as **signed** deg (`+` CCW / `-` CW). Probing never issues **G68**.

**Usage:** `M5011 [W<workOffset>]`

**Parameters:**
- `W`: Optional **0-indexed** WCS (same as **M5010**). Default: current WCS (`move.motionSystems[0].workplaceNumber`; not the obsolete `move.workplaceNumber`).

**Policy (`nxtG68Policy` / last probe `Q`) — only when a job file is running.** Default **0** when **Q** was omitted on the last **M6520** / **nxt-wcs-apply** (or never armed):
- **0** — `M291` prompt (`Skew: +0.047 deg (CCW). Apply G68 to G54?` / `-` and **CW**). Apply / Skip
- **1** — apply **G68** without prompt (unattended CAM)
- **2** — translation only; **G69** even if θ is stored

**Behavior:** No job file, Q2, tiny/null θ, or Skip → **G69** via **`nxt-job-g68-clear.g`**. Job Q0 Apply / Q1 → **`nxt-job-g68-apply.g`** (`G90` / `G17` / `G68` bound to live G10). Arms **`nxtJobG68Deg`** / **`nxtJobG68Wcs`**. **tpost** restores G68 only while **`nxtJobG68Deg`** is set. Cleared on **cancel** / job **stop** / probe apply / Console **M5011**. Not written to **`nxt-user-vars.g`** or **`nxt-user-wcs.g`**.

**After a restart:** the stored skew **`nxtWPDeg`** is saved in **`nxt-user-wcs.g`** with the origins, so **M5011** still finds it. **`nxtG68Policy`** is not saved: it is back to **0** (prompt) until the next probe arms another **Q**.

---

### M5000: Get Machine Position

Retrieves the current machine position for all axes (the coordinates `G53` moves use, with no WCS or tool offset) and stores it in `global.nxtAbsPos`.

**Usage:** `M5000`

**Results:** Updates `global.nxtAbsPos` vector with current positions.

---

### M5014: Backlash With a Dial or Digital Indicator

Measures one axis's backlash with a dial or digital indicator: reads it at the same commanded position after arriving from each side. Each pair is A (away by `L` and back, so the last move is toward the face) and B (toward by `L` and back, so the last move is away from it); backlash = |mean(B − A)|. Steps/mm and where the indicator was zeroed cancel out. The Calibration tab runs it (step 1).

**Usage:** `M5014 X0|Y0|Z0 D<±1> [L<mm>] [R<pairs>] [F<mm/min>] [V1]`

**Parameters:**
- Exactly one of `X|Y|Z` (value ignored). Not for A.
- `D`: direction away from the face (`+1` / `-1`). Z: `+1` only, the default (the indicator is under the collet nut or on the spindle, so Z up is always away).
- `L`: leg length, default **2** mm (more than 0, at most 5). The indicator stays in contact the whole time.
- `R`: reading pairs, default **3** (1 to 5)
- `F`: feed for the legs, default **300** mm/min
- `V1`: check: keep the current `M425`; the pairs should then be near 0

**Behavior:** Prompt to set the indicator (with jog; Cancel changes nothing) → checks that `L` both ways stays inside the axis limits → saves the axis's `M425` and sets it to 0 (not with `V1`) → prompt to zero the indicator → `R` pairs, each reading entered in a number prompt (with its sign; on a dial, minus for the other side of 0, the same way every time) → restores `M425`. Every exit restores `M425`, Cancel included.

**Results:** `global.nxtCalBacklashMeas = {axis index, backlash, mean(B − A), min(B − A), max(B − A), 1 if V1 else 0, the axis's M425 before the test}`; the readings are echoed.

---

### M5017: The 1-2-3 Block for Steps/mm and Deflection

Measures a 1-2-3 block standing on its side (on a 1 × 3 in face, so it's 2 in tall) for the Calibration tab (steps 2–4), which works out steps/mm and probe deflection from two positions.

- **Position 1:** the 3 in side along X, the 1 in side along Y.
- **Position 2:** turned a quarter turn: 1 in along X, 3 in along Y.

**Usage:** `M5017 P1|P2 [Z1] [B<mm>]`

**Parameters:**
- `P`: the block's position, 1 or 2 (required)
- `Z1`: Z steps/mm too (position 1 only)
- `B`: with `Z1`, how far in front of the block's −Y face the bed is touched, default **30** mm (20 to 60), so the probe body clears the block

**Requirements:** touch probe on and configured, the probe tool selected. Jog over the middle of the block, up to 20 mm above it: within about 2 mm across the block and 4 mm along it.

**Behavior:**
- Touches the top 3/8 in (9.5 mm) across the short side from the start (at most 20 mm down): in front of the middle in position 1, left of it in position 2. A holed block's holes run down the middle of each face, however they're spaced along it, so this misses them.
- Without `Z1`: goes to 5 mm above the top and runs `G6503 S1` (3 points a face, 8 mm clearance, 5 mm reach, skew limit 5°). The side touches are 4 mm below the top, above the chamfers of a holed block's side holes in either position.
- With `Z1`: one `G6512` touch per face instead, for the middle and the position check. Then, after a prompt that says where they go, 3 touches on the bed (at the middle and 20 mm either side) and 2 on the top (12.7 mm either side of the middle, 3/8 in in front of it). Both touch downward, so probe offsets and backlash cancel. It stops if the bed touches, or the top touches, differ by more than 0.05 mm (a slot or a chip).
- After each side touch the probe backs off at 200 mm/min, not at a rapid, so the block isn't shaken.
- Each size must be within 0.5 mm of the block's size for that position, else it stops with "Is the block in position {n}?".
- It doesn't look for a block turned the wrong way or lying flat: on a holed block any spot beside it can be over a hole. Every move is a protected move (`G6550`) or a probe cycle, so such a block stops at the first move that comes down on it ("G6550: Protected move failed …") or at a touch that finds nothing ("G6512: Probe failed to trigger").

**Block sizes:** `global.nxtCalBlockMm = {1 in, 2 in, 3 in}` when set (measured), else 25.4 / 50.8 / 76.2. Z uses the 2 in size.

**Results:** `global.nxtCalBlockMeas = {P, size along X, size along Y, steps/mm X, Y, Z, M425 X, Y, deflection X, Y, top Z, bed Z}`: top and bed Z (machine coordinates) are null without `Z1`; steps/mm, `M425` and deflection are the ones in effect. With `Z1` the sizes come from one touch per face, without a skew fit. The sizes are echoed.

---

### M6515: Check Machine Limits

Validates that target coordinates are within machine limits.

**Usage:** `M6515 [X<pos>] [Y<pos>] [Z<pos>] [A<pos>]`

**Parameters:**
- `X|Y|Z|A`: Coordinates to validate

**Behavior:** Aborts with error if any coordinate exceeds machine limits.

---

### M6520: Set WCS Offset from Probe Result

Sets a Work Coordinate System (WCS) origin from the probe results table. **`G10 L2`**: **X/Y** use stored tip **M5000** coordinates; **Z** uses **tool-normalized** work-surface machine coords (**G6512** stores `hit − L1` at capture). Does **not** subtract `tools[].offsets` again at apply. Does **not** use **`G10 L20`**. After **G10** and WCS select, **`G53 G1` parks only when both X and Y were flagged** (corner/center) to those stored millimetres (**Z/A pinned** from the current pose — **never work `G0 X0 Y0`**, which nested **G53/G38** treat as **machine home**). **Single-axis X1 or Y1 does not travel** (avoids parking into a probed face; callers self-park first). **Never `G0 Z0`**. Callers raise to jog **startZ** first. **`M400`** before **G10** and before the park. Aborts if applied XY origin is **0,0** while the mill is not near machine origin (empty table vs real origin at home).

**Z:** **G6512** writes **`hitZ + tools[].offsets[2]`** (machine Z of the touch plus the tool's L1, so user Z is 0 there) into the results table (legacy MOS **G6510.1** / **G37.1** used raw **`mosMI`** with **L1 = 0** by convention). No Z deflection / tip radius. **`M6520 … Z1`** sets that value as work **Z0** via **G10 L2** only — no **`G0 Z0`**. Cycles (**G6510** / **G6520**) return to jog **startZ**.

**A:** **`M6520 … A1`** touches off the **current homed machine A** (`move.axes[3].machinePosition`), not probe-table slot 3 (XY/Z cycles leave that slot **0**). **`G10 L2 A{current}`** so work A reads **0**; A is **not** G53-parked. Aborts if A is unmapped or not homed.

**Usage:** `M6520 P<resultIndex> W<wcsNumber> [X1] [Y1] [Z1] [A1] [Q<mode>] [T<maxSkewDeg>]`

**Parameters:**
- `P`: Probe results table index (0-8) — **required**
- `W`: WCS number (1-9 for `G10 L2 P` / G54⋯) — **required**
- `X1|Y1|Z1`: Axis **presence** flags — at least one of these or **A1** required. RRF meta needs a number after the letter (`X1`, not bare `X`); the value is ignored. See [`docs/RRF_META_PITFALLS.md`](docs/RRF_META_PITFALLS.md) §1c.
- `A1`: Touch off the live rotary pose (not table slot 3). Same presence-flag form as **X1**.
- `Q`: Job-start rotation policy for **M5011** (only while a job file is running): **0** = prompt at job start; **1** = apply **G68** at **M5011** without prompt; **2** = translation only (never **G68**). Console **M5011** always **G69**. **Omitted = Q0** (prompt), including Probe Results push.
- `T`: Optional cap on `|θ|` in degrees (default `global.nxtProbeMaxSkewDeg`); abort **M6520** if exceeded

**Rotation:** Does **not** issue **G68**. When both **X** and **Y** are updated and `|θ| ≥ 0.0005`, stores **`nxtWPDeg[W−1]`**. A single-axis apply (**X1** or **Y1** only, e.g. **G6504** / **G6505**) keeps the stored skew, so re-probing one edge doesn't drop a skew measured earlier; **M5011** still asks before applying it unless the last probe passed **Q1**, and **nxt-wcs-clear** resets it. Arms **`nxtG68Policy`** from **Q** (**omitted = Q0** prompt). Always **G69** (via **`nxt-job-g68-clear.g`**) after the XY park so post-probe jogging is not rotated. CAM posts call **M5011** at job start; **G68** applies only if a job file is running. **G68** rotation direction was corrected in **RRF 3.6.1** (anticlockwise **R**); nxt on branch **`v0.7.0`** targets **RRF 3.7.x** ([`docs/RRF_REFERENCE.md`](docs/RRF_REFERENCE.md)). See `docs/DETAILS.md` (nxt native probing section).

**Job scope:** **M5011** (not **M6520**) stores **`nxtJobG68Deg`** / **`nxtJobG68Wcs`** when **G68** is applied. Rotation **persists across toolchanges** (`tpost` re-asserts via `nxt-job-g68-restore.g` after paths that may `G69`). It is **cleared on cancel**, on **job finish** via `stop.g` (not while paused), **after probing** (**M6520** / **nxt-wcs-apply** **G69**), and on **Console M5011**. The job's **G68** is not written to `nxt-user-vars.g` or **`nxt-user-wcs.g`**; the stored skew (**`nxtWPDeg`**) is (below).

**SD persist:** After a successful apply, **`nxt-user-wcs-sync.g`** rewrites **`0:/sys/nxt-user-wcs.g`** from live **`move.axes[].workplaceOffsets`** (`G10 L2` per WCS), the stored skews (`set global.nxtWPDeg[n]`, read by **M5011**) and the current WCS select. **`nxt.g`** loads that file after the board pack so origins and skews survive **M999** and power cycles. **M5010** (rotation bit, so also **nxt-wcs-clear**) saves too, so a cleared skew stays cleared. Disable with **`set global.nxtAutoPersistWcs = false`** in **`nxt-user-overrides.g`**. UI edits go through **`nxt-wcs-set.g`** / **`nxt-wcs-clear.g`** (and Activate after **`nxt-select-wcs.g`**) so they persist. Bare **`G10 L2`** (console) is not auto-captured until the next apply/set/clear or **`M98 P"nxt-user-wcs-sync.g"`**.

**Probe cycles:** With **`U`** on most **G650x**, the macro stores results at row **`U−1`** and calls **`M6520 P{U−1} W{U} …`** directly (not via **`M98`**, which cannot pass **`P`**). **G6500** / **G6501** / **G6508** / **G6509** / **G6510** / **G6520** instead call **`M98 P"nxt-wcs-apply.g" I{U−1} W{U} …`** after self-parking (apply-only; result index is **`I`** because **`M98`** steals **`P`**).

### nxt-wcs-apply.g: Apply WCS from probe result (no travel)

Shared helper used by **G6500** / **G6501** / **G6508** / **G6509** / **G6510** / **G6520** after **G53** air park at the fit (or jog start for single-face). Same **G10 L2** as **M6520** (**X/Y** tip M5000; **Z** tool-normalized at **G6512** capture; never **L20**), **`nxt-select-wcs.g`** (skipped when **W** is already active), **Q** arming, and **G69** as **M6520**. **`A1`** is current-pose A touch-off, same as **M6520**. **`M400`** before **G10**. Does **not** travel (already **G53**-parked at the fit). Echoes **machinePosition**, **userPosition**, and origin-vs-machine deltas after apply (user XY should be ≈ 0; Z remains jog **startZ**). Aborts a **0,0** XY origin if the mill is not near machine origin.

**Usage:** `M98 P"nxt-wcs-apply.g" I<resultIndex> W<wcsNumber> [X1] [Y1] [Z1] [A1] [Q] [T]`

**Parameters:** Same axis / `Q` / `T` semantics as **M6520**, except result index is **`I`** (not **`P`** — **`M98`** reserves **`P`** for the filename).

**Persist:** Same **`nxt-user-wcs-sync.g`** write as **M6520** (live **`G10 L2`** dump and stored skews; **G68** itself not stored).

**Example:**
```gcode
; Auto chain (recommended from UI): bore + apply G54 (already parked at center)
G6500 U1 D25.4 L10 Q0

; Manual: measure only into P3, then apply to G55 (M6520 G53-parks at stored XY)
G6500 P3 D25.4 L10
M6520 P3 W2 X1 Y1 Q0
```

**How it works:**
- Reads the probe result from `P`, issues **G10 L2 P{W}** for flagged axes as stored M5000/G6513 feature coords (presence of the letter matters; **0** is a valid origin *at machine home*; unflagged axes untouched)
- Selects the WCS via **`M98 P"nxt-select-wcs.g" W{W}`** (literal **G54…G59.3**; RRF forbids `G{53+W}`)
- If **X** and **Y** are flagged and `|θ|` is non-trivial and within **T**, stores **`nxtWPDeg[W−1]`**. Arms **`nxtG68Policy`** from **Q** (**omitted = Q0**)
- **`G53 G1`** to stored L2 **XY only when both X and Y are flagged** (**Z/A pinned**); single-axis **X1**/**Y1** does not travel. **Never work `G0 X0 Y0`**, **never Z0**. Echoes machine vs user vs origin. Always **G69**
- Callers raise Z to **startZ** first; **G6510** returns to jog start (edges: start XY+Z; Top/A: startZ) then **nxt-wcs-apply**; **G6520** stays at **startZ**

### nxt-user-wcs-sync.g: Persist WCS origins to SD

Rewrites **`0:/sys/nxt-user-wcs.g`** from live **`move.axes[].workplaceOffsets`** as **`G10 L2 P{1…}`**, then the stored skews as `set global.nxtWPDeg[n] = θ` (only for a WCS that has one, inside `if { exists(global.nxtWPDeg) }`), then **`nxt-select-wcs.g`** for the current WCS. Called at the end of **M6520**, **nxt-wcs-apply.g**, **nxt-wcs-set.g**, and by **M5010** when it resets rotation (so also **nxt-wcs-clear.g**). **`nxt.g`** loads the file after the board pack. See **SD persist** under **M6520**.

**Usage:** `M98 P"nxt-user-wcs-sync.g"`

### nxt-wcs-set.g: Set WCS origin from the UI (no travel)

Operator edit of a live **G10 L2** origin (Probing → Work offsets). Same **L2** contract as **M6520** (machine coords; never **L20**). **No** `G0`, **G69**, **`nxtWPDeg`**, or WCS select. Axis letters are millimetre **values** (omit unchanged axes). Ends with **`nxt-user-wcs-sync.g`**.

**Usage:** `M98 P"nxt-wcs-set.g" W<wcsNumber> [X<mm>] [Y<mm>] [Z<mm>] [A<mm>]`

**Parameters:**
- `W`: WCS number (1-9 for G54–G59.3) — **required**
- `X`/`Y`/`Z`/`A`: Origin values to write; at least one required

**Example:**
```gcode
M98 P"nxt-wcs-set.g" W1 X100.0000 Y50.0000
```

### nxt-wcs-clear.g: Zero WCS origin and probe metadata

Zeros live **G10 L2** X/Y/Z (and **A** when that axis exists), then **`M5010 W{W−1}`** (M5010's **W** is **0-indexed**). Does **not** clear **`nxtProbeResults`**. No travel, **G69**, or WCS select. **M5010** resets the skew and runs **`nxt-user-wcs-sync.g`**, so the zeroed origin and the cleared skew are saved.

**Usage:** `M98 P"nxt-wcs-clear.g" W<wcsNumber>`

**Example:**
```gcode
M98 P"nxt-wcs-clear.g" W2
```

---

### M6521: Clear Probe Result

Clears one or all entries in the probe results table.

**Usage:** `M6521 [P<resultIndex>]`

**Parameters:**
- `P`: Probe results table index (0-8) to clear. If omitted, clears all results.

**Examples:**
```gcode
M6521 P0    ; Clear result at index 0
M6521       ; Clear all results
```

---

### M6522: Average Probe Results

Averages two probe results and stores the result in the first index. Only averages axes that have non-zero values in BOTH results.

**Usage:** `M6522 P<index1> Q<index2>`

**Parameters:**
- `P`: First probe results table index - receives the averaged result - **REQUIRED**
- `Q`: Second probe results table index to average with P - **REQUIRED**

**Example:**
```gcode
; Probe same feature twice for accuracy
G6500 P0 D25.4 L10    ; First bore probe
G6500 P1 D25.4 L10    ; Second bore probe
M6522 P0 Q1           ; Average results into index 0
M6520 P0 W1 X1 Y1       ; Push averaged result to G54
```

---

### M6523: Probe Cycle Output Calibration (repeatability)

Runs multiple full **G6512** Z probe cycles at a fixed reference surface (touch probe or toolsetter), then reports **min**, **max**, **range**, and **mean** of the compensated Z results. Use to validate or tune probe repeatability limits (`nxtTouchProbe*` / `nxtToolSetter*` or `nxt-user-overrides.g`). See [docs/CALIBRATION.md](docs/CALIBRATION.md).

**Usage:** `M6523 [B<0|1>] [C<count>] [Z<targetZ>] [F<feed>] [L<limitMm>] [O<outerRetries>]`

**Parameters:**
- `B`: Reference probe — **0** = touch probe, **1** = toolsetter (default: touch if feature enabled, else toolsetter)
- `C`: Number of **G6512** cycles (default **10**, max **50**)
- `Z`: Machine Z target for **G6512** (default: reference surface Z from `nxtTouchProbeRefPos` or `nxtToolSetterPos`)
- `F`, `L`, `O`: Passed through to **G6512** (`L`/`O`: optional `nxtTouchProbe*` / `nxtToolSetter*` overrides, else `nxtProbeMaxSampleSpreadMm` / `nxtProbeSampleOuterRetries`)

Approach height before each cycle is **Z max** (`move.axes[2].max`).

**Requirements:**
- **B0:** Touch probe enabled (`nxtFeatureTouchProbe` or legacy `mosFeatTouchProbe`), `nxtTouchProbeRefPos` set, valid `nxtTouchProbeID` sensor; selects **`T{global.nxtProbeToolID}`** if another tool is active (runs normal tool-change macros); prompts until the probe input reads active
- **B1:** Toolsetter enabled (`nxtFeatureToolSetter` or legacy `mosFeatToolSetter`), `nxtToolSetterPos` set, current tool over setter (same as **G37**)

**Examples:**
```gcode
M6523 B0 C10            ; selects probe tool if needed, then 10 cycles at touch reference
M6523 B1 C10            ; 10 cycles at toolsetter
M6523 B0 C20 Z120.5 L0.01
```

Does not modify globals or `nxt-user-overrides.g` (report only).

---

### M6524: Set RGB Work Light

Sets the addressable RGB work light via **M150** when the RGB light feature is enabled.

**Usage:** `M6524 R<0-255> U<0-255> B<0-255>`

**Parameters:**
- `R`, `U`, `B`: Color components (each clamped to 0–255; default 0 if omitted).  
  Green is **`U`**, not `G` — RRF treats `Gnnn` on the same line as a G-code (e.g. `G102`).

**Requirements:** `nxtFeatureRgbLight`; a strip: nxt creates it with `M950` when the board pack sets `nxtRGBPin`, or uses strip `E{nxtRGBStrip}` from the machine's own config (for example the stock Milo `leds.g`).

**Behavior:** Ensures `M950` if needed, then `M150 E{nxtRGBStrip} R… U… B… W0 P255 S{nxtRGBCount} F0`.

---

### M6525: Prepare for Plugin Update

Pauses or resumes the nxt daemon forever-loop so DWC/DSF can install or upgrade the plugin ZIP without failing on an open `0:/sys/daemon.g`.

**Usage:** `M6525 [S1]`

**Parameters:**
- `S1`: Apply pending `0:/sys/daemon.install` (via `nxt-daemon-install.g`) if present, then set `global.nxtDaemonEnabled = true`
- (default): Set `nxtDaemonEnabled = false`, wait `2 × nxtDaemonInterval`, leave paused

**When to use:** Before upgrading from a build that still shipped `sd/sys/daemon.g` in the plugin file list (DSF uninstall must delete that open file). Newer ZIPs ship `daemon.install` instead; after the one-time migration, routine updates usually do not need a pause. Reboot or `M98 P"nxt.g"` / `M6525 S1` applies a pending install.

### M7601: Print WCS Details

Echoes what probing stored for a WCS: centre, radius, corner, surface and skew. With `global.nxtExpertMode` on, it prints the raw variables instead.

**Usage:** `M7601 [W<index>]`

**Parameters:**
- `W`: WCS index, 0-based (0 = G54); default is the current WCS

---

## Global Variables

### Probe Results Table

- **`global.nxtProbeResults`**: Vector storing up to 9 probe results (rows 0-8, one per WCS `U`1-9)
  - Each entry is a vector: `[X, Y, Z, A, rotation]`
  - Coordinates in mm, rotation in degrees
  - `null` indicates empty slot

### Last Probe Result

- **`global.nxtLastProbeResult`**: Single value from most recent G6512 probe
  - Used internally by probing cycles
  - X/Y: tip radius + deflection; Z: raw trigger (no deflection, no tip radius)

### Absolute Position

- **`global.nxtAbsPos`**: Current machine position (`G53` coordinates, no offsets)
  - Updated by M5000
  - Vector: `[X, Y, Z, A]`

### Calibration

- **`global.nxtProbeDeflectionBasis`**, **`nxtCalBlockMm`**, **`nxtCalBacklashMeas`**, **`nxtCalBlockMeas`**, **`nxtProbeBlockSize`**: see [docs/CALIBRATION.md](docs/CALIBRATION.md#globals).

### WCS persist

- **`global.nxtAutoPersistWcs`**: When true (default), **M6520** / **nxt-wcs-apply** / **nxt-wcs-set** / **nxt-wcs-clear** / **M5010** (rotation reset) rewrite **`0:/sys/nxt-user-wcs.g`**. Set false in **`nxt-user-overrides.g`** to skip SD writes. File is **`G10 L2`**, the stored skews (**`nxtWPDeg`**) and the current WCS select (not **G68**, **`nxtG68Policy`** or **`nxtProbeResults`**).

---

## Workflow Examples

### Basic Probing Workflow

```gcode
; 1. Bore probe to find center
G6500 P0 D25.4 L10

; 2. Top-face probe on same feature (operator-relative N=4; O=travel from jog)
G6510 P0 N4 O5
; Legacy absolute Z target: G6510 P0 Z-20

; 3. Push complete coordinates to G54
M6520 P0 W1 X1 Y1 Z1
```

### Multi-Probe Averaging

```gcode
; Probe vise corner twice for accuracy
G6520 P0 N0 L5 H50 I40   ; First probe (front-left corner, 50 x 40 mm part)
G6520 P1 N0 L5 H50 I40   ; Second probe
M6522 P0 Q1              ; Average results
M6520 P0 W1 X1 Y1 Z1     ; Push to G54
```

### Sequential Feature Probing

```gcode
; Probe multiple features into different result slots
G6500 P0 D25.4 L10   ; Bore 1
G6500 P1 D12.7 L10   ; Bore 2
G6508 P2 N0 L5 H50 I40   ; Outside corner Front Left (N=0)

; Push each to different WCS
M6520 P0 W1 X1 Y1      ; Bore 1 -> G54
M6520 P1 W2 X1 Y1      ; Bore 2 -> G55
M6520 P2 W3 X1 Y1      ; Corner -> G56
```
