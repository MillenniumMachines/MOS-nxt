# RepRapFirmware reference version (nxt)

When **evaluating macros, meta G-code, object-model assumptions, or G/M-code behavior**, use this repository’s **reference** board firmware for the **current release branch**:

| | |
|---|---|
| **Branch** | `v0.7.0` |
| **Reference RRF** | **3.7.1** (3.7.x line; release candidates until 3.7.1 is released) |
| **DWC build pin** | [`ci/dwc-build-ref`](../ci/dwc-build-ref) → `v3.7.1-rc.1` |
| **Purpose** | Default version to check against release notes, G-code dictionary, and OM fields when reviewing or implementing nxt changes on this line |

This is the **evaluation target**: PR review, macro design, and docs on branch **`v0.7.0`** should be checked for compatibility with **RRF 3.7.x** unless a change explicitly documents a different floor or ceiling.

**Version alignment:** nxt **`v0.M.0`** branches target RRF/DWC **`3.M.x`**. See [VERSIONING.md](VERSIONING.md).

**Minimum machine requirement** may still be lower for end users on older lines (see [README.md](../README.md)); the reference version is what **developers and reviewers** treat as canonical on **`v0.7.0`**.

**Migration from 3.6:** [RRF_3.7_MIGRATION.md](RRF_3.7_MIGRATION.md)

**Meta pitfalls (probing / macros):** [RRF_META_PITFALLS.md](RRF_META_PITFALLS.md) — `^` is not power, 3-axis `G6550`, dive from jogged `startZ`, `nxtProbeHitXY` null, line length.

**Useful links**

- [Duet3D G-code dictionary](https://docs.duet3d.com/User_manual/Reference/Gcodes) (select documentation matching the reference RRF generation)
- [RepRapFirmware releases](https://github.com/Duet3D/RepRapFirmware/releases)
- [Object model documentation](https://github.com/Duet3D/RepRapFirmware/wiki/Object-Model-Documentation)
- [RRF 3.7.1-rc.1 release notes (changes since 3.7.0)](https://github.com/Duet3D/RepRapFirmware/wiki/Changelog-RRF-3.x-RC#reprapfirmware-371-rc1)
- [RRF 3.7.0 release notes (changes since 3.6.3)](https://github.com/Duet3D/RepRapFirmware/wiki/Changelog-RRF-3.x#reprapfirmware-370)

**Note:** nxt applies **`G68`** for XY workpiece rotation at **job start** (**M5011**), not immediately after probing. **G68** rotation direction was fixed in **RRF 3.6.1** (anticlockwise **R**, matching CNC convention); **G68** per motion system landed in **3.6.2**. The **3.7** line inherits those fixes. On the Scylla, **3.7.0** moved **G0** / **G1** to the wrong place while **G68** was active; TeamGloomy's **3.7.1** fixes it ([#109](https://github.com/MillenniumMachines/MOS-nxt/issues/109)). nxt arms session **`nxtJobG68Deg`** when **M5011** applies rotation and clears it at job end and after probe apply — see [DETAILS.md](DETAILS.md) (native probing / job-scoped G68).
