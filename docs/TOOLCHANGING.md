# Tool changing in nxt

This note ties together **RepRapFirmware (RRF) stock tool change behaviour**, **nxt’s tooling macros**, and the **optional magazine / ATC extension** (firmware globals + macros). The **nxt DWC plugin Tool Library** lists only **configured RRF tools**; **magazine / job-sequence / ATC operator UI** is intended to live in the **mos-atc** DWC plugin when that pack is installed—not in base nxt.

---

## 1. RRF baseline: `T` and tool-change macros

RRF selects tools with **`Tn`** (e.g. `T3`). For each tool change, the firmware runs these macros from **`0:/sys/`** in order:

| Macro   | Typical role |
|--------|----------------|
| **`tfree.g`** | Run **before** releasing the current tool. |
| **`tpre.g`**  | Run **before** selecting the new tool. |
| **`tpost.g`** | Run **after** the new tool is active. |

RRF looks for a per-tool file first (`tfree3.g`, `tpre3.g`, `tpost3.g` for tool 3) and falls back to the generic name. **`T… P0`** runs no tool-change macros.

**Official references:**

- [RepRapFirmware G-code reference](https://docs.duet3d.com/User_manual/Reference/Gcodes) (`T`, `M563`, `G10`)
- [Duet3D — Tool changing](https://docs.duet3d.com/en/User_manual/Tuning/Tool_changing) (tool-change macros)

nxt installs the generic **`tfree.g`**, **`tpre.g`** and **`tpost.g`** on **`0:/sys/`** (sources in `macros/tooling/`), so every tool uses them. Don't add per-tool `tfreeN.g` / `tpreN.g` / `tpostN.g` files: RRF would run those instead of nxt's. `tfree` asks the operator to remove the old tool, `tpre` asks for the new one to be installed, and `tpost` measures a cutting tool on the tool setter (`nxt-ts-measure.g`) and sets its offset (the touch probe is handled separately). If no setter Z is stored, `tpost` asks for **`M5016`** and finishes without setting the offset.

**Operator Cancel:** Install (`tpre`) and Remove (`tfree`) use **`M291 S4`** with **`K{"OK","Cancel"}`** — **not** `S3`. On RRF, **`S3` Cancel aborts the file**, which ends the tool change before nxt's cancel handling runs (since RRF 3.7.1) and can take down DCS on **USB SBC**. Cancel sets **`global.nxtToolChangeCancelled`** and **`M99`** (do **not** `abort` inside the T stack). Config / tip-check failures in `tpre`, `tpost`, and `nxt-probe-sensor-wait` are also **soft-fail** so RRF can finish the `T` stack. RRF always finishes the `T` command, so the macros choose the tool it ends on (RRF 3.7.x takes the change's target from the last `T`, and re-selecting the current tool starts no second change):

- **Remove cancelled** (`tfree`): the old tool is still in the spindle. `tfree` sends **`T{state.currentTool} P0`**, so the old tool stays selected with its offset. `tpre` skips the install and `tpost` skips measurement.
- **Install cancelled** (`tpre`): the old tool is already out. `nxt-tc-install-cancelled.g` sends **`T-1 P0`**, in a job too, so no tool is selected and the next `T` for that number is a full change with a measure. `tpost` doesn't run.

Then `nxt-tc-cancelled.g` (from `tpost`, or from `nxt-tc-install-cancelled.g`) decides by `state.status`:

- **Job running** (`processing`): it ends the job with **`M0`**, RRF's normal end of job, so `stop.g` runs and the `T` stack finishes. Not `M25`: RRF would pause at once, inside the `T` stack, and stay "paused" with no job (#43).
- **Resuming** (`resume.g`'s `T R1`): RRF refuses `M25` and `M0` while resuming, and after `resume.g` it moves back to the pause point and carries on. So the flag stays set, and `resume.g` asks to **change the tool again** or make an **emergency stop** (#44). The emergency stop is `M999`, which restarts the board, as DWC's emergency stop does: after `M112` alone the board would stay halted until reset. It never resumes after a cancelled change.
- **Anything else** (console, or a change while the job is paused): the flag is cleared and the tool-change macro returns normally, so console and jog commands remain available.

Probe cycles that select the probe themselves (`G6511`, `M6523`, `G6600`) stop when the probe change was cancelled. If status is still Changing Tool with `nxtToolChangeState` null, use **`M999`** (no RRF API to clear a wedged T-change).

---

## 2. nxt base install vs optional extension

### Base nxt (`nxt-vars.g`)

On a normal nxt install, **`nxt-vars.g` does not define** magazine globals (`atcMagazineCount`, `atcPocketToTool`, etc.). **`nxt.g`** loads **`nxt-tooltable.g`** when **`nxtTT`** is not already defined, pre-allocating **`nxtET`** / **`nxtTT`** (after a MOS import it copies **`mosTT`** / **`mosET`** across). **[`macros/utilities/M4000.g`](../macros/utilities/M4000.g)** and **[`macros/utilities/M4001.g`](../macros/utilities/M4001.g)** on **`0:/sys/`** define RRF tools from the CAM post (radius and name in `M4000`, optional probe deflections in `X`/`Y`, optional flute count **`F`** and flute length **`L`**) and keep **`nxtTT`** in sync for the Tool Library. Spindle binding uses **`global.nxtSpindleID`**, defaulting to **0** when unset (optional **`I`** overrides, same as MillenniumOS). Magazine / bay globals remain absent until the optional pack is installed.

### RRF `tools[]` vs cutter geometry

Standard RepRapFirmware **does not** put cutter radius or diameter on **`machine.model.tools[n]`** in the object model (tool name, spindle mapping, offsets, etc. are there; geometry is not). **`M4000`** uses **`M563`** for the real tool row and **`global.nxtTT`** for post-processor radius (optional probe deflections **`X`/`Y`**, optional **`nxtTT[n][2]`** / **`[3]`** for flute count **`F`** and flute length mm **`L`**; **`-1`** = unset). The **nxt DWC Tool Library** treats **`tools[n]`** as the primary record and **enriches display** with **`nxtRadiusMm`** / **`nxtDiameterMm`** and **`nxtFluteCount`** / **`nxtFluteLengthMm`** via **`augmentRrfToolForNxtUi`** in the plugin (OM-first for radius if a future RRF adds native fields, else **`nxtTT`**).

**Persisting the library:** Use **Tool Library → Save to board** to replace **`0:/sys/nxt-user-tools.g`** (HTTP path **`/sys/nxt-user-tools.g`** for `rr_upload`). The file contains one **`M4000`** line per tool (name, radius, spindle override, optional **`X`/`Y`** and **`F`/`L`** from **`nxtTT`** when set) and, when present in the OM, a **`G10 L1 P…`** line with axis offsets (**`tools[n].offsets`** vs **`move.axes`** order). **`nxt.g`** runs **`M98 P"nxt-user-tools.g"`** after **`nxt-user-vars.g`** when the file exists, so definitions survive **M999** and power cycles. **Reload from SD** runs the same macro without a full restart.

**Auto-save from CAM / console / toolsetter:** After each successful **`M4000`** or **`M4001`**, and after a successful measured **`G10 L1`** in **`tpost`**, **`nxt-user-tools-sync.g`** rewrites **`nxt-user-tools.g`** from the live **`tools[]`** / **`nxtTT`** (same idea as the DWC save). This is skipped while the persistence file itself is **`M98`**-loading: the file must start with the **`nxtUserToolsLoadDepth`** wrapper (Tool Library save emits it; **`nxt-user-tools-sync.g`** always emits it) so **`M4000`** lines inside the file do not truncate it mid-load. Disable repeated SD writes with **`set global.nxtAutoPersistTools = false`** in **`nxt-user-overrides.g`** (copy `nxt-user-overrides.g.example` to create it). Don't put it in `nxt-user-vars.g`: **Save Configuration** rewrites that file. **Upgrading from an earlier nxt:** `nxt-vars.g` now declares `nxtAutoPersistTools`, so an old `global nxtAutoPersistTools = false` line stops boot with "variable already exists". Change it to `set global.nxtAutoPersistTools = false`. Bare console **`G10 L1`** (no **`M4000`** / **`tpost`**) is not auto-captured until the next **`M4000`**/**`M4001`**, successful **`tpost`** measure, UI save, or manual **`M98 P"nxt-user-tools-sync.g"`**.

**Optional daemon reload:** Meta G-code exposes **`fileexists()`** but not a portable SD “file changed” / mtime, so nxt cannot poll **`nxt-user-tools.g`** for edits by itself. To have **`daemon.g`** re-run **`M98 P"nxt-user-tools.g"`** after you upload a new library (refreshing **`tools[]`** / **`nxtTT`** without **`M999`**), add **`set global.nxtUserToolsDaemonReload = true`** to **`nxt-user-overrides.g`**. Then create an empty sentinel **`0:/sys/nxt-user-tools.reload.requested`** (zero-byte file via **`rr_upload`** or any editor). While **`state.status`** is **`idle`** and **`nxtUserToolsLoadDepth`** is inactive, **`nxt/nxt-user-tools-reload-daemon.g`** (under **`0:/sys/nxt/`**, called from **`macros/daemon/nxt-daemon.g`**) removes the sentinel with **`M472`** and runs **`M98 P"nxt-user-tools.g"`**. At boot, **`nxt.g`** still loads the file only when **`fileexists("0:/sys/nxt-user-tools.g")`**, echoes status, and sets **`global.nxtUserToolsFilePresent`**.

### Optional tool changer extension

The ATC macro pack and its **MosAtc** DWC plugin are separate from nxt and not published yet. If you install a **compatible macro pack** on the machine (same object-model wire format as the legacy mos-atc-style pack), the firmware may expose globals such as:

- `atcMagazineCount`, `atcSlotsPerMagazine`, `atcPocketCount`
- `atcPocketToTool`, `atcToolToPocket`
- `atcEnabled`, `atcToolChangeMode`, `atcBayMode`
- Job sequence arrays (`atcJobSeq*`) if your post processor fills them

**Enable:** Configuration → **Tool Changer (ATC)** → `nxtFeatureAtc` → **Save**, then reboot. Boot loads MosAtc init macros from SD only when the flag is on (`skipInitDispatch` in `nxt.g`). Install the **MosAtc** DWC plugin for operator UI. Leave the flag **off** when ATC is not installed — avoids ~800B+ `atc*` globals in the OM `global` key.

Base **nxt** does not drive those from its Tool Library panel. Use the **mos-atc** DWC plugin (paired with that macro pack) for magazine layout, bay cards, job sequence, and M870–M879 / M401x controls. **`ui/src/utils/nxtToolChangerOm.ts`** remains the shared OM key / M-code map for that plugin or forks.

**Single source of truth for OM key names in the repo:**  
`ui/src/utils/nxtToolChangerOm.ts` — export **`NxtToolChangerOmKeys`** maps stable nxt-side names to the actual RRF global strings (unchanged for compatibility with installed firmware).

**M-code numbers** for that extension (used by **mos-atc** UI, not base nxt Tool Library):  
`NxtToolChangerExtensionM` in the same file (e.g. 870–879, 4010–4014). The pack must provide matching `M*.g` files on `0:/sys/` (or your board’s sys path).

---

## 3. Probe tool index in the UI

The Tool Library highlights the touch probe using, in order:

1. **`global.nxtProbeToolID`** (RRF tool index for the probe / datum tool), then  
2. Optional legacy **`global.mosPTID`** if the extension firmware defines it.

**`global.nxtTouchProbeID`** is the **touch probe sensor** ID for `G6512` / probing macros, not the tool-table slot.

---

## 4. Tool radius in the object model

The panel uses **RRF tool object fields** (`radius` / `diameter` on `tools[]`) if a future RRF adds them, and otherwise **`nxtTT[tool][0]`**, the radius `M4000` stores. See **`resolveToolRadiusMm`** in `nxtToolChangerOm.ts`.

---

## 5. Related files

| Area | Path |
|------|------|
| nxt default globals | `macros/system/nxt-vars.g`, `macros/system/nxt-tooltable.g` (nxtTT / nxtET) |
| Persisted tool library (optional) | `0:/sys/nxt-user-tools.g` — `M4000` + `G10 L1`; written from DWC Tool Library or by hand; see `macros/system/nxt-user-tools.g.example` |
| Tool-change macros (installed on `0:/sys/`) | `macros/tooling/tfree.g`, `tpre.g`, `tpost.g` |
| DWC OM helpers + key map | `ui/src/utils/nxtToolChangerOm.ts` |
| Tool Library (configured RRF tools only) | `ui/src/components/panels/ToolManagementPanel.vue` |
| `nxt-user-tools.g` builder | `ui/src/utils/nxtUserToolsFile.ts` |
| SD rewrite after M4000/M4001 | `macros/system/nxt-user-tools-sync.g` |
| Optional daemon reload (sentinel) | `macros/daemon/nxt-user-tools-reload-daemon.g` → `0:/sys/nxt/` (invoked from `nxt-daemon.g`) |
| OM helpers + key map (for mos-atc UI) | `ui/src/utils/nxtToolChangerOm.ts` |

When adding or renaming firmware globals in a **fork** of the extension pack, update **`NxtToolChangerOmKeys`** (and this doc) so the mos-atc UI stays aligned.
