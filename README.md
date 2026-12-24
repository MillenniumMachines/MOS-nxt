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
- Stock Preparation (experimental): a tab on the nxt page that faces rectangular or round stock with the loaded tool, without CAM. Tested on one machine so far, with rectangular stock only, so do an air cut first. See [STOCK_PREPARATION.md](docs/STOCK_PREPARATION.md) and [#151](https://github.com/MillenniumMachines/MOS-nxt/issues/151).
- Enclosure fans (experimental): an extraction fan and an optional fresh-air intake fan that run while mist or flood coolant is on, each with its own power setting, plus a run-on after the coolant stops. Not yet tested with a real filter enclosure. See [M7–M9](GCODE.md#m7-m71-m8-m9-coolant-control) and [#30](https://github.com/MillenniumMachines/MOS-nxt/issues/30).

## Usage

Install nxt as described under [Installation](#installation) below: from an RRF-Configs zip, as an upgrade from MillenniumOS, or added to your own RRF 3.7.1 config.

## Liability

You are fully responsible for running the code contained in this library on your own machine. It has been tested on a number of different machines by different people, and is written from a safety-first perspective, but it is a fool who thinks that they can write software without bugs, and it is a (somewhat lesser) fool to _use_ that software and not expect occasional shenanigans. These shenanigans might cost you money in the best case, and blood in the worst - and by using this software you agree that we are not liable for any losses that might occur to you or others during your use of the software.

It is up to you, and only you, to take the relevant precautions when using nxt - run your tool paths without a workpiece installed and spindle disabled, test the probing routines with soft(er) items (e.g. a roll of tape for bore probe, a cardboard box for block or corner probes), stay away from the machine when it is moving and ___ALWAYS WEAR EYE PROTECTION___!

Remember that this is designed for machines that can really hurt you if you're not careful. This software tries its best to protect you but nothing can stand in the way of a really determined idiot :sweat_smile:

## Bugs, Issues, Support

If you find any bugs or issues, please create an issue on this repository. Best-effort support is available via our [Discord](https://discord.gg/ya4UUj7ax2).

## Changes since v0.7.0-rc9

The release notes list every merged pull request. These are the changes that need something from you, or that change what the machine does.

**Before upgrading**

- **Update RRF and DWC to 3.7.1.** rc9 ran on 3.7.0-beta.1; this release needs 3.7.1, and its plugin only loads in DWC 3.7.1. For the Scylla, that's TeamGloomy's [3.7.1 release](https://github.com/gloomyandy/RepRapFirmware/releases/tag/v3.7.1). See [Notes](#notes) and [RRF_3.7_MIGRATION.md](docs/RRF_3.7_MIGRATION.md) ([#127](https://github.com/MillenniumMachines/MOS-nxt/pull/127)).
- **If you use ArborCTL, update it to [v0.7.0-rc5](https://github.com/MillenniumMachines/ArborCTL/releases/tag/v0.7.0-rc5) or later.** Earlier releases are built for DWC 3.7.0 and don't load in DWC 3.7.1.

**After upgrading**

- **Measure the probe deflection again** (Calibration, step 2, the block in position 1). Probing no longer averages its fast first touch, and deflection measured before included it ([#55](https://github.com/MillenniumMachines/MOS-nxt/pull/55)). The deflection now also records the steps/mm and backlash it was measured with, and a deflection from before shows "Not recorded" until you measure it ([#132](https://github.com/MillenniumMachines/MOS-nxt/pull/132)).
- **Tool library auto-save opt-out:** if `nxt-user-overrides.g` has `global nxtAutoPersistTools = false`, change it to `set global.nxtAutoPersistTools = false`. Otherwise boot stops with "variable already exists" ([#80](https://github.com/MillenniumMachines/MOS-nxt/pull/80)).
- **`G6508`, `G6509` and `G6520`:** `H` and `I` are now the part's lengths along X and Y, as in the guided cycles. If you call these with `H` and `I` yourself, swap them ([#84](https://github.com/MillenniumMachines/MOS-nxt/pull/84)).
- **Scylla cabinet fan:** the default is now `aux1` (PA5), to match the UEB wiring. If your fan is on PA4, choose `aux0` in Configuration ([#48](https://github.com/MillenniumMachines/MOS-nxt/pull/48)).
- **Board and machine packs** (Pack load Auto) now use the values of the RRF-Configs Scylla configs: V2.0 Milo travel X348 Y210 and Miley Y210, first homing pass at 1000 mm/min on V2.0 and 2500 on v1.5 X and Y, segmentation `M669 K0 S10 T1`, motor current 2800 mA, the 2.8 A rating of the BOM and kit motors (it was 3000), v1.5 Z standstill 10% with RRF's usual idle drop and cabinet fan at 50%. The default probe polarity has swapped to toolsetter `!PE_7` and touch probe `PE_15`: if you have never saved Configuration, check that both probes trigger as they should. The homing files change only when you press Apply platform sys files ([#171](https://github.com/MillenniumMachines/MOS-nxt/issues/171)).
- **Milo and Miley V2.0 endstops:** the `v2.0-milo` and `v2.0-miley` packs now invert the X, Y and Z endstop pins, for the LJ8A3-2-Z/AY sensors in the BOM. Other sensors may not need it; see [NXT_BOARD_HOMING.md](docs/NXT_BOARD_HOMING.md) ([#49](https://github.com/MillenniumMachines/MOS-nxt/pull/49)).
- **FreeCAD:** there's a new post for FreeCAD 26.3's machine-based post path, `nxt_machine_post.py`, with machine files for the Milo and Miley. The old post is now `nxt_legacy_post.py` and works as before ([#24](https://github.com/MillenniumMachines/MOS-nxt/pull/24)). The [FreeCAD post README](post-processors/freecad/README.md) says which FreeCAD builds each needs. In the machine post, a `G4` in a Custom operation is in seconds: write `G4 S0.5` for half a second, not `G4 P500` ([#67](https://github.com/MillenniumMachines/MOS-nxt/pull/67)).

**What works differently**

- **Cancelled tool change:** in a job, cancelling a tool change now ends the job, and `stop.g` runs. If you cancel the removal, the old tool stays selected; if you cancel the install, no tool is selected. A change cancelled while resuming a paused job asks you to change the tool again or make an emergency stop ([#101](https://github.com/MillenniumMachines/MOS-nxt/pull/101), [#104](https://github.com/MillenniumMachines/MOS-nxt/pull/104)).
- **`M4000`** asks before it redefines the tool in the spindle as a different cutter ([#63](https://github.com/MillenniumMachines/MOS-nxt/pull/63)). A different name counts, and FreeCAD numbers the tool controllers it copies (`TC: 6mm Endmill001`), so each job of a document can give the same tool another name. The machine post gives a copy the original's name, so nxt doesn't ask; see [Tool names](post-processors/freecad/README.md#tool-names) ([#156](https://github.com/MillenniumMachines/MOS-nxt/pull/156)). The legacy post uses the numbered name, so with it nxt asks at the start of such a job: choose Same cutter.
- **`G37`** measures the loaded tool on the toolsetter and sets its tool length offset, as in MillenniumOS ([#95](https://github.com/MillenniumMachines/MOS-nxt/pull/95)).
- **Tool lengths are saved** to the tool library after each measured tool change ([#56](https://github.com/MillenniumMachines/MOS-nxt/pull/56)).
- **Bore and boss probes** (`G6500`, `G6501`) stop with an error when their touches don't agree within `nxtProbeMaxSampleSpreadMm`, as surface probes already did ([#54](https://github.com/MillenniumMachines/MOS-nxt/pull/54)).
- **Jog position:** `G6502` needs the jog within `C` (5 mm by default) of the pocket centre, and from the panel the pocket must be over 10 mm each way ([#94](https://github.com/MillenniumMachines/MOS-nxt/pull/94)). `G6520` needs it within `E` of the corner ([#92](https://github.com/MillenniumMachines/MOS-nxt/pull/92)).
- **Fusion post:** Low Memory Mode is now off by default, so arcs come out as `G2`/`G3` ([#106](https://github.com/MillenniumMachines/MOS-nxt/pull/106)). Warp speed mode now outputs the `G0` moves it describes ([#87](https://github.com/MillenniumMachines/MOS-nxt/pull/87)).
- **Calibration** is one path in the Calibration tab: backlash with a dial or digital indicator (`M5014`), then steps/mm and probe deflection from a 1-2-3 block on its side (`M5017`). `G9000`, `M5015` and `M5018` are gone. See [CALIBRATION.md](docs/CALIBRATION.md) ([#132](https://github.com/MillenniumMachines/MOS-nxt/pull/132)).
- **Stock Preparation** is a tab on the nxt page: it faces rectangular or round stock with the loaded tool, without CAM. In rc9 the panel was disabled. It's experimental and has only cut rectangular stock so far, so do an air cut first. The nxt page now also opens on the tab you used last. See [STOCK_PREPARATION.md](docs/STOCK_PREPARATION.md) ([#153](https://github.com/MillenniumMachines/MOS-nxt/pull/153)).
- **Rectangle pocket and block probes** (`G6502`, `G6503`) now measure the part's skew; it always came out as 0. Once the result is applied to a work coordinate system (WCS, G54 to G59.3), a job that uses it asks at the start whether to apply the skew, as after a corner probe ([#89](https://github.com/MillenniumMachines/MOS-nxt/pull/89), [#94](https://github.com/MillenniumMachines/MOS-nxt/pull/94)).
- **Probing at job start** (`G6600`): Reprobe, or a WCS with no origin yet, now lists the probe cycles, as MillenniumOS did, and runs the one you pick on the job's WCS. The list comes back until you press Done, so X/Y and Z can come from different cycles. Before, it offered only the vise corner, and the Probing tab couldn't be used while it waited. The vise corner also asks for the probe distance and the side depth now ([#148](https://github.com/MillenniumMachines/MOS-nxt/pull/148)).
- **Cancel in a probing prompt** stops the whole routine. Before, it ended only the macro that showed the prompt, and the macro that called it carried on: a job went on after Cancel in the job-start probing (`G6600`), on whatever origin the WCS had. In a job, Cancel in `G6600`'s prompts or in a probe cycle it runs now ends the job, like the Cancel choice in its menu. On a machine without a toolsetter, Cancel in the Z touch-off after a tool change (`G37.1`) ends the job as a cancelled tool change does ([#128](https://github.com/MillenniumMachines/MOS-nxt/issues/128)).
- **Probing Cycles' Target WCS** is the machine's active WCS unless you pick another one in the panel. A pick isn't saved and is dropped when the active WCS changes, and the panel warns while the two differ. Before, it could come back with an old choice after a reload ([#150](https://github.com/MillenniumMachines/MOS-nxt/pull/150)).
- **Kept over a restart:** probed skews ([#123](https://github.com/MillenniumMachines/MOS-nxt/pull/123)), calibrated steps/mm and backlash ([#96](https://github.com/MillenniumMachines/MOS-nxt/pull/96)) and the toolsetter datum ([#91](https://github.com/MillenniumMachines/MOS-nxt/pull/91)).
- **MillenniumOS settings import** works when `mos-user-vars.g` is the only MillenniumOS file left, as after a fresh SD card or a MillenniumOS uninstall, and when MillenniumOS had no touch probe deflection. Before, the import stopped with an error in both cases, and nxt didn't load. Run again on a machine that's already set up (`M98 P"nxt-mos-import.g"`), it now also saves the platform and the other text settings correctly ([#173](https://github.com/MillenniumMachines/MOS-nxt/issues/173)).
- **Wide tools:** with `nxtToolSetterRadius` set, tools wider than the toolsetter pad are also touched around their rim, where face mills are lowest ([#85](https://github.com/MillenniumMachines/MOS-nxt/pull/85)).
- **Spindle with ArborCTL:** `M3.9` and `M4.9` stop the job if ArborCTL can't reach the VFD or the spindle doesn't start, and `M5.9` asks you to confirm the spindle has stopped when it can't tell ([#139](https://github.com/MillenniumMachines/MOS-nxt/pull/139)). They wait for ArborCTL's ramp times, and for a reading ArborCTL took after the command, also when a daemon pass takes longer than the ramp ([#182](https://github.com/MillenniumMachines/MOS-nxt/issues/182), [#183](https://github.com/MillenniumMachines/MOS-nxt/issues/183)). `M3.9` and `M4.9` also keep waiting past the ramp time while the spindle is still changing speed. Before, a job could start cutting before the spindle was at speed ([#194](https://github.com/MillenniumMachines/MOS-nxt/issues/194)).
- **Machine Power with the RRF-Configs Safety Net:** when `estop.g` sets up the relay as ATX power (`M81 C"relayctr"`), `M80.9`, `M81.9` and Status Activate and Deactivate switch it with `M80` and `M81`, and the board pack leaves the pin alone. Before, they switched gpOut 5, which doesn't exist there, so nxt couldn't turn the power on or off. nxt's E-stop examples are now `nxt-estop.g.example` and `nxt-trigger2.g.example`, so they no longer replace the RRF-Configs files of the same names. Upgrading from an earlier nxt removes the `estop.g.example` and `trigger2.g.example` it put in `0:/sys/`; your own `estop.g` and `trigger2.g` stay ([#170](https://github.com/MillenniumMachines/MOS-nxt/issues/170)).
- **E-stop input for Machine Power:** Configuration, Machine Power, sets which gpIn the E-stop is on, or none, and what it reads while pressed. `M80.9`, `nxt-relay.g` and Status Activate refuse while it reads pressed, and say so when that input isn't set up. Before, they only looked at gpIn 0, so they didn't see an E-stop on gpIn 1, as the RRF-Configs Safety Net examples set it up. The default is still gpIn 0, reading 1 when pressed; with an `estop.g` that uses `M950 J1`, choose gpIn 1 ([#180](https://github.com/MillenniumMachines/MOS-nxt/issues/180)).
- **Machine Power after a start:** with the RRF-Configs Safety Net on TeamGloomy firmware, nxt now starts with the power off and asks for it. Before, it took the power for on after every start, so `M80.9` answered "already on", Activate was greyed out and the motors had no power ([#188](https://github.com/MillenniumMachines/MOS-nxt/issues/188)).
- **Air blast** (`M7.1`) comes back on when a paused job resumes. Before, only mist and flood did ([#154](https://github.com/MillenniumMachines/MOS-nxt/pull/154)).
- **Variable spindle speed** (`M7000`) now ends with the job that turned it on, also when the job is cancelled or stops early. Before, it stayed on until `M7001` or a restart. It also changes the speed only while a tool is selected ([#149](https://github.com/MillenniumMachines/MOS-nxt/issues/149)).
- **The `sys` folder** opens in DWC again (**Files → Explorer**). RRF refuses some long folder lists when they're asked for in full pages, and nxt's files make `0:/sys` long enough. On a standalone board, nxt now has DWC ask for small pages ([#189](https://github.com/MillenniumMachines/MOS-nxt/issues/189)).
- **First setup:** the touch probe and toolsetter can be turned on, and the configuration and datum saved, before Calibration has measured the probe deflection and the toolsetter position. Before, a new install couldn't get there without typed-in values ([#190](https://github.com/MillenniumMachines/MOS-nxt/issues/190)). A job still stops at its start until the deflection is measured.
- **Apply platform sys files** copies each `0:/sys/` file it replaces with different content to `0:/sys/nxt-backup/<date>_<time>/` first, and with Pack load preference Off it warns that the files are probably the machine's own ([#172](https://github.com/MillenniumMachines/MOS-nxt/issues/172)).
- **Release files:** the posts and their machine files now come as one zip per CAM program, `nxt-<version>-freecad-post.zip` and `nxt-<version>-fusion-post.zip`, next to the nxt zip ([#166](https://github.com/MillenniumMachines/MOS-nxt/issues/166)).
- **VFD tab Apply** no longer sends a 0 Hz maximum frequency to the VFD. The tab took the spindle's RPM range from DWC's copy of the object model, which can lack it (RRF reports it only to verbose queries), and used 0 in its place. It now reads the range from the machine when it opens and again before Apply, and keeps Apply off while the range is unknown or its maximum is 0. ArborCTL's own panel had the same bug ([#174](https://github.com/MillenniumMachines/MOS-nxt/issues/174)).

---

## Information for Advanced users and Developers

The information contained here is for advanced users who want to understand further how nxt works, and what it is capable of. Installing nxt and setting it up for the first time are covered on the [docs site](https://millenniummachines.github.io/docs/nxt/). For everything else, this README and the [docs](docs/) folder are the reference.

### Notes

- You _must_ be using RRF and DWC **3.7.1** or a later 3.7.x on branch **`v0.7.0`**. For the Scylla, that's TeamGloomy's [3.7.1 release](https://github.com/gloomyandy/RepRapFirmware/releases/tag/v3.7.1). On the Scylla, RRF 3.7.0 moves `G0`/`G1` to the wrong place while `G68` is active, which nxt uses for a probed skew, and the plugin needs DWC 3.7.1 ([#109](https://github.com/MillenniumMachines/MOS-nxt/issues/109)). The 3.7.0 betas aren't supported either: on the Scylla, spindle speed control does not work on 3.7.0-beta.1 ([#29](https://github.com/MillenniumMachines/MOS-nxt/issues/29)). nxt uses meta G-code features that do not exist in earlier versions. For **3.6.x** machines, stay on nxt **`v0.6.0`** releases.
- **Reference firmware for development:** when reviewing or extending nxt on branch **`v0.7.0`**, treat **[RepRapFirmware 3.7.1](docs/RRF_REFERENCE.md)** as the evaluation baseline. See [`docs/VERSIONING.md`](docs/VERSIONING.md).
- nxt includes a background daemon loop (source [`macros/system/daemon.g`](macros/system/daemon.g)). Plugin ZIPs ship it as `sd/sys/daemon.install`; [`nxt.g`](macros/system/nxt.g) renames it to `0:/sys/daemon.g` so DSF upgrades do not overwrite an open forever-loop file. If an older install still lists `daemon.g` in the plugin file list, use **Prepare for plugin update** in the UI (or `M6525`) once before upgrading — see [docs/PLUGIN_LOAD_TROUBLESHOOTING.md](docs/PLUGIN_LOAD_TROUBLESHOOTING.md). For custom background tasks, create `user-daemon.g` in `/sys` (nxt runs it each daemon tick). Do not use long-running loops inside `user-daemon.g`.

### RRF Config

You need a working RRF config with all of your machine axes moving in the right direction before you start.

If you can't home your machine, make that work first - setting up nxt in its Configuration tab will be impossible without a machine that moves correctly.

You need to configure your Toolsetter and optionally, Touch Probe, in RRF before trying to use them in nxt.

This involves configuring both of them as Z probes, which can be done with the `M558` command.

**Scylla board packs** ship default `toolsetter.g` (K1 / `PE_7`) and `touchprobe.g` (K0 / `PE_15`, type P5). Place overrides at `0:/sys/toolsetter.g` or `0:/sys/touchprobe.g` if needed. Other boards still need explicit `M558` in `config.g` (or equivalent) above where `nxt.g` is included — for example:

```gcode

; Configure the touch probe as Z-Probe 0 on pin "probe" - mainboard specific, DO NOT COPY AND PASTE!
; Type P5             = filtered digital
; Dive Height H2      = back-off 2mm before repeat probing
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

One issue in RRF as it currently stands affects nxt jobs:

- Arcs jerk while a probed skew is applied. When a job applies a probed skew (`M5011` sets `G68`), RRF starts each `G2`/`G3` arc at the wrong point on its circle, off by twice the skew angle. The tool stays on the arc's path, but at one end of each arc it makes a short move backwards, which shows as a jerk or a brief stop. The length of that move is the arc's radius times twice the skew angle (in radians): about 0.7 mm on a 120 mm radius at a skew of 0.17°, and 0.03 mm on a 5 mm radius. Straight moves aren't affected. This has been in RRF since 3.6.1, and 3.7.1 has it too. It's reported as [RRF #1390](https://github.com/Duet3D/RepRapFirmware/issues/1390), and the fix is ready for RRF 3.7.2, which isn't released yet. Until your board runs a release with the fix, there are two ways around it:
  - Post arcs as straight moves. In the Fusion post, turn on **Low Memory Mode**. In FreeCAD, turn on **Split Arcs** for the machine in the Machine editor (`processing.split_arcs` in the `.fcm`), then post the job again.
  - Run the job without the skew. Square the workpiece to the machine's axes, and choose **Skip** when the job asks whether to apply the skew. If the job must line up with features cut in an earlier job on the same workpiece, make the same choice in both.

#### Open issues tracked for 0.7.x

These are known and tracked for a later 0.7.x release:

- **Babystepping** ([#140](https://github.com/MillenniumMachines/MOS-nxt/issues/140)): while a babystep is set (`M290`, or DWC's babystep buttons), probe cycles and tool changes move Z by the babystep each time they return to a position they recorded, and a probed Z origin is off by it. With a positive babystep, their moves to the top of Z fail with "target position outside machine limits". RRF keeps a babystep until you clear it or restart the board, so clear it with `M290 R0 S0` before probing or a tool change.
- **Simultaneous 4th-axis jobs** ([#110](https://github.com/MillenniumMachines/MOS-nxt/issues/110)): experimental and untested, from either post. From Fusion they may make unsafe moves, such as feeds far above the programmed feed. FreeCAD's post doesn't output inverse-time feeds (`G93`) yet, so a toolpath that turns A while cutting gets a mm/min feed on a move that's mostly rotation. Indexed (3+1) jobs aren't affected.
- **Pendant on the PanelDue port** ([#93](https://github.com/MillenniumMachines/MOS-nxt/issues/93)): reported on a Scylla with a pendant on `P3`: DWC stops updating the machine's status and position, while commands still work. Not reproduced yet.
- **Machine Power dialog** ([#35](https://github.com/MillenniumMachines/MOS-nxt/issues/35)): the Activate dialog only appears on the nxt page, not on the Dashboard.
- **Probing tab finishes early** ([#164](https://github.com/MillenniumMachines/MOS-nxt/issues/164)): on a standalone board, the Probing tab takes a cycle's first message as its end. Once probing starts, Start probing is enabled again and "finished" shows while the probe is still moving, and a failure after that shows only in the console. Wait for the cycle to end before you start another.
- **Forward + Reverse VFD wiring** ([#97](https://github.com/MillenniumMachines/MOS-nxt/pull/97)): the Configuration → Spindle setting for a VFD wired to separate forward and reverse inputs (`M950 T1`) hasn't been tested on such a VFD yet. The setting saves and comes back after a restart, but `M3`/`M4` running the spindle each way with speed control is unchecked. If you use it, test it first without a workpiece and let us know how it behaves.

#### Troubleshooting

To help us work out any issues, please include these in any issue you create, or with any help request in Discord:

- the nxt version: send `echo global.nxtVersion` in the console;
- the whole output of `M122`;
- the console messages from around the problem, errors included.

---

## Installation

nxt needs RepRapFirmware and Duet Web Control 3.7.1 (see [Notes](#notes)). There are three ways to install it. Whichever you use, nxt keeps its own settings in `0:/sys/nxt-user-vars.g`, which its Configuration tab writes.

### From an RRF-Configs zip

For the Milo V1.5 LDO kit and the Milo and Miley V2.0, all on a BTT Scylla V1.0. The [RRF-Configs](https://github.com/MillenniumMachines/RRF-Configs/releases) zip for your machine has RRF 3.7.1, DWC 3.7.1, nxt and a complete machine config: you extract it to an SD card and boot. Follow [Installing nxt](https://millenniummachines.github.io/docs/nxt/install/) on the docs site. The zips have nxt from [v23.12.26-prerelease](https://github.com/MillenniumMachines/RRF-Configs/releases/tag/v23.12.26-prerelease) on; older releases, including the one marked Latest for now, have MillenniumOS.

The zip's config sets up the board and the machine, so in nxt's Configuration leave **Pack load preference** Off, and don't use **Apply platform sys files**. When you set the platform, nxt asks whether to apply that platform's homing and sys files: choose Cancel.

### Upgrading from MillenniumOS

Follow [Upgrading from MillenniumOS](https://millenniummachines.github.io/docs/nxt/upgrade_from_millenniumos/) on the docs site. RRF and DWC go to 3.7.1, nxt replaces MillenniumOS, and `config.g` runs `nxt.g` instead of `mos.g`.

Keep `0:/sys/mos-user-vars.g`, the file MillenniumOS's configuration wizard wrote. At its first boot, while there's no `nxt-user-vars.g` yet, nxt imports your MillenniumOS settings from it (features, spindle, coolant outputs, touch probe and toolsetter) and saves them in `nxt-user-vars.g`. This works with or without the rest of MillenniumOS on the card. Check the settings in Configuration afterwards.

### Adding nxt to your own RRF 3.7.1 config

For other machines, or a config you look after yourself. Before you start, the machine must home and move every axis the right way, with the touch probe and toolsetter set up as Z probes (see [RRF Config](#rrf-config)).

1. **Download** the `nxt-vX.X.X.zip` package.
2. In Duet Web Control, navigate to **Settings → Plugins**.
3. Click **Install Plugin** and upload the ZIP. Start the plugin once installed. When you install over an earlier nxt version, DWC may show `Error: Failed to delete 0:/sys/daemon.install`. You can ignore it: the install still completes ([#103](https://github.com/MillenniumMachines/MOS-nxt/issues/103)).
4. Open `0:/sys/config.g` (in DWC: **Files → Explorer**, the `sys` folder) and add `M98 P"nxt.g"` at the end. If it runs `mos.g`, remove that line (see [Upgrading from MillenniumOS](#upgrading-from-millenniumos)).
5. Run `M999` to restart the board and load nxt.
6. In **Configuration**, set up the machine (platform, touch probe, toolsetter, spindle, outputs) and **Save**. Leave **Pack load preference** Off. When you change the platform, nxt asks whether to apply that platform's homing and sys files: choose Cancel, as they would replace your own `home*.g` and `board.txt`. For the RGB light, your config has to set up the LED strip first (`M950 E0`), for example `M950 E0 C"PD_6"` for a strip on the Scylla's RGB header.
7. Optional tuning: the plugin installs `0:/sys/nxt-user-overrides.g.example`; copy it to `nxt-user-overrides.g` to override globals last in `nxt.g` before `global.nxtLoaded` is set (probe repeatability, etc.).
8. For CAM, download the zip for your CAM program from the same release: `nxt-vX.X.X-freecad-post.zip` ([FreeCAD post](post-processors/freecad/README.md)) or `nxt-vX.X.X-fusion-post.zip` ([Fusion post](post-processors/fusion-360/README.md)). Each has the post and its machine files.

#### Letting nxt set up the board and machine (packs)

nxt also has board and machine packs for the Milo and Miley on a Scylla. At every boot they set up the pins, drivers, motor currents, fans, outputs, probes, travel and endstops, in place of those parts of `config.g`: an option for a machine whose config is old or hand-edited.

Back up `0:/sys` and follow the steps above. Then do these without restarting in between:

1. Put your network setup in `0:/sys/network.g`. The packs load that file, and without it they put the board on its own WiFi network.
2. In Configuration, set the **Platform** and **Motor supply**, set **Pack load preference** to Auto, and **Save**.
3. Use **Apply platform sys files**. It copies the platform's `home*.g` and the board's `board.txt` to `0:/sys/`. If your Scylla has TeamGloomy's ESP32 WiFi/Ethernet adapter, change `wifi.moduleType` in that `board.txt` to `esp32eth`.
4. Take everything except `M98 P"nxt.g"` out of `config.g`. The packs also load your `estop.g`, `toolsetter.g`, `touchprobe.g` and `user-config.g`, if you have them.
5. Restart, and check the endstops, homing directions and travel again before you use the machine.

See [NXT_BOARD_CONFIG.md](docs/NXT_BOARD_CONFIG.md) and [NXT_BOARD_HOMING.md](docs/NXT_BOARD_HOMING.md).

## DWC Plugin Development

The nxt UI is a **Vue 3 / Vuetify 4** plugin for [Duet Web Control](https://github.com/Duet3D/DuetWebControl) **3.7.x** on branch **`v0.7.0`** (`dwcVersion` in [`ui/plugin.json`](ui/plugin.json)). It is built inside the DWC tree pinned in [`ci/dwc-build-ref`](ci/dwc-build-ref) and runs on DWC's own Vue, Vuetify and Pinia, so their versions follow that pin (DWC 3.7.1: Vue 3.5, Vuetify 4, Pinia 4). See [docs/VERSIONING.md](docs/VERSIONING.md).

For building and testing **additional** nxt-compatible plugins (sibling repos, catalog, plugin ZIP), see [docs/LOCAL_PLUGIN_BUILD_AND_TEST.md](docs/LOCAL_PLUGIN_BUILD_AND_TEST.md).

### Quick Start

**Prerequisites:** a local copy of [DuetWebControl](https://github.com/Duet3D/DuetWebControl) at the tag in [`ci/dwc-build-ref`](ci/dwc-build-ref) (currently **`v3.7.1`**), with `npm install` run in it. `./dist/ci-fetch-dwc.sh` fetches that tree into `./dwc-build`. DWC 3.7 builds with Vite and needs Node ^20.19 or ≥22.12.

```powershell
# 1. Link the UI into DWC's plugin folder (Windows junction) — the folder name MUST match plugin.json "id"
mklink /J "<DWC_ROOT>\src\plugins\nxt" "<THIS_REPO>\ui"

# On Linux/macOS use a symlink instead:
# ln -s <THIS_REPO>/ui <DWC_ROOT>/src/plugins/nxt

# 2. Start the Vite dev server from the DWC root
cd <DWC_ROOT>
npm run dev
# → http://localhost:3000/
```

DWC finds `src/plugins/nxt/plugin.json` and loads nxt as a built-in plugin. On first load: cancel the "Connect to Machine" dialog → **Settings → Plugins** → start **nxt** → it appears under **Control** in the sidebar.

### What the Plugin Provides

**Control → nxt** has these tabs:

| Tab | Features |
|-----|----------|
| **Status** | Positions, the selected tool and WCS, spindle, touch probe and toolsetter state, machine power, RGB light |
| **Configuration** | Feature switches, spindle, touch probe, toolsetter, platform and board pack, outputs (coolant and fans), machine power ([CONFIGURATION_UI.md](docs/CONFIGURATION_UI.md)) |
| **Calibration** | Datum setup, backlash, steps/mm and probe deflection ([CALIBRATION.md](docs/CALIBRATION.md)) |
| **Probing** | Work offsets, the probing cycles with their parameters, and the probe results table with push to a WCS |
| **Stock Preparation** | Facing rectangular or round stock with the loaded tool, without CAM: pattern, stepover, depth, finishing pass and a toolpath preview, then save the program or run it. Experimental ([STOCK_PREPARATION.md](docs/STOCK_PREPARATION.md)) |
| **Maintenance** | Axis travel and coolant run time with service reminders, idle actions |
| **VFD** | ArborCTL's VFD settings; shown only when ArborCTL is installed |

**Control → Tool Library** is a separate sidebar item: add, edit and delete tools, import a Fusion tool library, and save the library to the board or reload it ([TOOLCHANGING.md](docs/TOOLCHANGING.md)).

With nxt installed, DWC also shows nxt's own layout on every page (`registerLayout`, `NxtShell`): the selected tool, its Z offset, the WCS and the spindle. **Settings → Display** switches back to DWC's built-in layout.

### `ui/tsconfig.json`

`ui/tsconfig.json` maps `@/*` imports to a DuetWebControl checkout next to this repository (`../../DuetWebControl/src`), so editors and TypeScript tools resolve DWC's imports from the linked folder. **Don't delete it.**

### Project Structure

```
ui/
├── plugin.json               # DWC plugin manifest (id: "nxt")
├── tsconfig.json             # TS config for the linked-folder dev setup
├── package.json              # Peer dependencies (three.js)
├── scripts/                  # Node tests for UI utilities
└── src/
    ├── index.ts              # Routes, layout, i18n and plugin data registration
    ├── nxt.vue               # Control → nxt (the tabs above)
    ├── layouts/NxtShell.vue  # Every-page CNC status layout
    ├── compat/               # Vue 2 / Vuex call shapes over DWC's Vue 3 and Pinia
    ├── components/
    │   ├── base/             # BaseComponent.vue — shared store access
    │   ├── panels/           # Status, Configuration, Calibration, Probing, Tool Library, VFD, ...
    │   └── overrides/        # DWC component overrides
    ├── generated/            # Board / machine pack manifest (dist/generate-nxt-config-manifest.mjs)
    ├── locales/en.json       # English text
    ├── utils/                # Object model helpers, persistence, calibration and probing maths
    └── workers/              # Web worker for toolpath generation
```

For detailed development workflow, see [docs/UI_DEVELOPMENT.md](docs/UI_DEVELOPMENT.md).

---

## Documentation

The [docs index](docs/README.md) lists every document. The ones most users need:

- **[GCODE.md](GCODE.md)** - nxt's G-codes and M-codes
- **[docs/CONFIGURATION_UI.md](docs/CONFIGURATION_UI.md)** - the Configuration tab
- **[docs/CALIBRATION.md](docs/CALIBRATION.md)** - steps/mm, backlash and probe deflection
- **[docs/TOOLSETTING.md](docs/TOOLSETTING.md)** and **[docs/TOOLCHANGING.md](docs/TOOLCHANGING.md)** - the toolsetter datum, tool changes and the tool library
- **[docs/NXT_BOARD_CONFIG.md](docs/NXT_BOARD_CONFIG.md)** and **[docs/NXT_BOARD_HOMING.md](docs/NXT_BOARD_HOMING.md)** - board and machine packs, homing
- **[docs/RRF_3.7_MIGRATION.md](docs/RRF_3.7_MIGRATION.md)** - moving from RRF 3.6 and nxt 0.6
- **[Fusion post](post-processors/fusion-360/README.md)** and **[FreeCAD posts](post-processors/freecad/README.md)**

For contributors: [docs/CODE.md](docs/CODE.md) (macro style), [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) and [docs/VERSIONING.md](docs/VERSIONING.md).

---

## In Depth

### Implemented G- and M- codes

See [GCODE.md](GCODE.md) for a description of all nxt implemented G- and M- codes.

### Post-processor

nxt is designed to work with a specific gcode dialect, designed for the Millennium Machines Milo. It does not support any other gcode dialects.

This is the start and end of a job from the Fusion post with its default settings, shortened. The FreeCAD posts use the same codes.

```gcode
(Exported by Fusion360)
(Post Processor: nxt v0.7.0 for Milo and Miley by Millennium Machines, ...)
...

(Begin preamble)

(Check nxt version matches post-processor version)
M4005 V"v0.7.0"

(Pass tool details to firmware)
M4000 P2 R1.5 S"3mm Flat Endmill"
M4000 P3 R3 S"6mm Flat Endmill"

(Probe reference surface if necessary)
G6511

(WCS Probing Mode: ON_CHANGE)

(Movement Configuration)
G90
G21
G94

(Park ready for WCS change)
G27

(Switch to WCS 1)
G54

(Probe origin in current WCS)
G6600

(Enable rotation compensation if necessary)
M5011

(TC: 3mm Flat Endmill L=12)
T2

(Enable Variable Spindle Speed Control)
M7000 P4000 V200

(Start spindle at requested RPM and wait for it to accelerate)
M3.9 S19000

(Begin operation adaptive2d: 2D Adaptive1)

(Move to starting position in X and Y)
G0 X10 Y-5

(Move to starting position in Z)
G0 Z15
...

(Disable Variable Spindle Speed Control)
M7001

(Begin postamble)
(Park)
G27

(Double-check spindle is stopped!)
M5.9
```

`G6600` asks the operator to probe the workpiece for that WCS (or keep the origin it has), and `T2` runs nxt's tool change, which measures the tool on the toolsetter. See [GCODE.md](GCODE.md) for each code.
