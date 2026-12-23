# nxt board and machine configuration (nxt-config)

nxt ships vendored **board packs** (controller pins, drives, fans) and **machine packs** (motion, limits, homing sources). On the SD card they live under `0:/sys/nxt-config/` (from `macros/nxt-config/` at build time).

## Directory layout

```
nxt-config/
  board/
    <shortName>/              RRF boards[].shortName (e.g. scylla1_0_h723)
      entry.g                 Board load chain
      pinmap.json             Named pins + free pins for UI assignment
      endstops.g, drives.g, fans.g, spindle.g, …
      motor-24v/ | motor-48v/ Optional supply variants

  machine/
    <machineId>/              global.nxtPlatformProfile (e.g. v1.5, v1.6, v2.0-milo, v2.0-miley, custom)
      OVERVIEW.txt
      entry.g                 Machine motion chain (no homing at boot)
      movement.g, limits.g, general.g, network-default.g, steps.g
      drives-dir.g, endstops.g   Stock Milo: M569 dirs + M574 min/max (after board)
      motors.g                v1.5, v2.0-milo, v2.0-miley: M906 / M917 / M84 (after board)
      drives-overlay.g, endstops.g, steps.g   Custom stubs → nxt-user-custom/
      homeall.g, homex.g, …   Deploy-only → 0:/sys/
      sys-deploy-manifest.txt
```

**Ownership:** Board packs own controller **pins**, sense resistors, `M584`/`M350`, and default `M906`/`M917`. Stock machine packs own XYZ **driver direction** (`drives-dir.g`), endstop **min/max** (`endstops.g`, re-issuing `M574` with board pins), and, for `v1.5`, `v2.0-milo` and `v2.0-miley`, motor currents (`motors.g`). The `v1.5`, `v2.0-milo` and `v2.0-miley` packs use the values of the matching RRF-Configs Scylla config (travel, homing speeds, segmentation, motors, fan, probes); `dist/check-pack-values.mjs` checks them. Custom regenerates full overlays under `0:/sys/nxt-user-custom/`.
Build-time manifest: `dist/generate-nxt-config-manifest.mjs` → `ui/src/generated/nxtConfigManifest.json`.

## Motor current, standstill and idle

The Scylla [`motor-24v/drives.g`](../macros/nxt-config/board/scylla1_0_h723/motor-24v/drives.g) and [`motor-48v/drives.g`](../macros/nxt-config/board/scylla1_0_h723/motor-48v/drives.g) set **`M906 X2800 Y2800 Z2800 I100`** and **`M917 X10 Y10 Z50`**, the defaults for `v1.6` and `custom`. The `v1.5`, `v2.0-milo` and `v2.0-miley` machine packs then set their own in `motors.g`:

| Machine | Run current (`M906`) | Standstill (`M917`) | After the idle timeout (`M84 S30`) |
|---------|----------------------|---------------------|------------------------------------|
| `v1.5` | 2800 mA | X10 Y10 Z10 | 30% of run current (`I30`, RRF's default) |
| `v2.0-milo`, `v2.0-miley` | 2800 mA | X10 Y10 Z50 | No drop (`I100`) |

The run current is the motors' rating. RRF's `M906` value is the peak current, which is what a stepper's rated current compares with. Every motor in the Milo BOMs is a 2.8 A NEMA 23: on V2.0, a 56 mm motor on X and a longer one on Y and Z; on v1.5, 56 mm motors such as the LDO-57STH56-2804AC in LDO's kit. LDO's V2 kit has 3.0 A motors (LDO-57STH81-3004AC) on Y and Z, so 2800 mA suits it too. `dist/check-pack-values.mjs` fails on any X, Y or Z current above 2800 mA in the packs. Standstill and idle are those of the RRF-Configs configs, except Z50 and `I100` on V2.0.

Standstill current applies a fraction of a second after an axis stops; the idle current applies once no axis has moved for the `M84` timeout. `I100` keeps the run current: with the default 30%, a gravity-loaded mill Z (8 mm lead) can settle a fraction of a millimetre after the timeout. Do **not** use **`M84 S0`** / **`M906 T0`**: RRF 3.5.1+ rejects those as "value must be greater than zero"; they never meant "always hold". RRF has one idle setting for all axes, so the machine pack's `I` also applies to an A axis ([`axis-a.g`](../macros/nxt-config/board/scylla1_0_h723/axis-a.g) sets `M906 A3500 I100` and `M917 A90`, and runs before the machine pack). nxt idle actions only dim RGB / drop the E-bay fan (`nxtIdleAfter`); they do not jog Z.

Pack changes reach the motors at the next restart after the plugin update installs them. If Z still creeps with motors holding, it is mechanical (leadscrew/coupler), not current.

| Machine | Homing deploy | Boards (shared) |
|---------|---------------|-----------------|
| `v1.5` | Y → max, Z steps 1600 | `scylla1_0_h723` 24/48 V |
| `v1.6` | Y → min (Y0), Z steps 800 | same board tree |
| `v2.0-milo` | Moving-table X, Y → min (Y0), Z steps 800; X homes to min | same board tree |
| `v2.0-miley` | Stationary X, Y → min (Y0), Z steps 800; X homes to max, X308 | same board tree |
| `custom` | Generated home*.g from endstop Min/Max; full Custom editor (`nxtCustom*`) | same board tree |

**RRF 3.7:** Fly CDYv3 (`cdy3_f4`) is **not** supported and is not shipped. Use Scylla packs only.

**Custom platform:** Configuration edits travel (XYZ required; A optional but complete when used), multi-pin endstops, steps/mm, drive map, `M569` directions, and `M906` currents. Values persist in `nxt-user-vars.g`; Save regenerates overlays under **`0:/sys/nxt-user-custom/`** (install-safe; not overwritten by the plugin ZIP) and deploys direction-aware `home*.g` (including `homea.g` when A is set). Stock `machine/custom/` stubs `M98` those user files. Overlays run **after** the board pack (board files stay stock). After upgrading from an older build that wrote overlays into `nxt-config/machine/custom/`, Save once to migrate.

Keep the SBC `global` OM under ~8KB — see [OM_GLOBAL_SIZE.md](OM_GLOBAL_SIZE.md).

**Homing:** [NXT_BOARD_HOMING.md](NXT_BOARD_HOMING.md)

## Two load paths

| Path | What runs | When |
|------|-----------|------|
| **Board + machine boot** | `M98` board `entry.g`, then `machine/<id>/entry.g` | Boot when `nxt-board-bootstrap.requested` exists |
| **Homing + board.txt deploy** | Copies `machine/<id>/home*.g` → `0:/sys/`; if the board pack has `board.txt`, also → `0:/sys/board.txt` | Configuration **Apply platform sys files** only |

Homing macros are **not** `M98`'d at boot. Root `board.txt` pin changes need a **reboot**.

## Boot order (firmware)

1. `config.g` → `M98 P"nxt.g"`.
2. `nxt.g` → `nxt-vars.g` → gated **`nxt-custom-globals.g`** → optional MOS import (nested skips double custom/user-vars load) → **`nxt-tooltable.g`** → **`nxt-probe-wcs.g`** (if `!nxtWPDeg`) → align WCS/OT → **`nxt-user-vars.g`** → **`nxt-board-pack-loader.g`** → tools → **`nxt-boot.g`** (probe sync only; sets `nxtBootOk`) → plugin-init once → RGB colours + single `M950` → **`nxt-cal-apply.g`** (saved Calibration `M92` / `M425`) → **`nxt-user-overrides.g` (last)** → **`nxtLoaded`** (boot returns; no blocking Safety Check).
3. Loader: `nxt-board-pack-resolve.g` → board entry → `machine/<nxtPlatformProfile>/entry.g` → optional `nxt-user-pinmap.g`.

Board `rgb.g` sets pin/strip only; strip type (`nxtRGBType`), colour order (`nxtRGBOrder`), and LED count (`nxtRGBCount`) come from Configuration → `nxt-user-vars.g`. `nxt.g` owns the post-colour `M950` (`T`/`K`/`U`). Without a board pack (`nxtRGBPin` null), nxt uses strip `E{nxtRGBStrip}` if the machine's config already created it, for example the stock Milo `leds.g`; its type and order stay as set there. Daemon caches plugin hook paths and runs plugin-init at most once (`nxtPluginsInited`).

Configuration / Calibration Save and Custom Apply share `persistNxtUserConfig` (bootstrap + custom sentinels idempotent).

Resolver path: `nxt-config/board/<shortName>/[motor-24v|motor-48v/]entry.g`.  
Legacy fallback (pre-refactor SD layout): `nxt/config/<platform>/boards/<shortName>/...` if the new path is missing.

## Network configuration

Machine packs load network settings from **`machine/<id>/entry.g`** (not board packs):

1. If **`0:/sys/network.g`** exists → `M98 P"network.g"` (user override; nxt does not ship this file).
2. Else → `M98 P"nxt-config/machine/<id>/network-default.g"` (vendored default).

**`network-default.g`** (v1.5 / v1.6 / v2.0-milo / v2.0-miley / custom) enables WiFi AP mode and **`M586 P0 S1`** (HTTP) on **standalone** boards. On **RRF 3.7+**, HTTP is off by default — the default file satisfies DWC and nxt Configuration saves without editing root `config.g`. In **SBC mode** (`exists(sbc)`), it skips `M552`/`M586` so boot does not error; the Pi/DSF owns networking.

| Situation | Action |
|-----------|--------|
| Stock Milo + bootstrap + no `network.g` | No change — default applies at boot |
| Custom **`network.g`** on SD | Audit for `M586 P0 S1` after RRF 3.7 upgrade |
| Bootstrap skipped | HTTP must be set in `config.g`, `network.g`, or `user-config.g` |

The Configuration UI does **not** deploy `network.g` (sys-deploy covers homing and optional board-pack `board.txt` only). See [RRF_3.7_MIGRATION.md](RRF_3.7_MIGRATION.md).

## Globals

| Global | Purpose |
|--------|---------|
| `nxtPlatformProfile` | Machine id → `nxt-config/machine/<id>/` |
| `nxtBoardShortNameOverride` | Optional board shortName override |
| `nxtBoardMotorVoltage` | `24` or `48` for motor variant dirs |
| `nxtBoardPackEntry` | Last board entry path loaded |

## Pack path convention

`nxt-board-pack-resolve.g` takes the board id from `nxtBoardShortNameOverride`, else `boards[0].shortName`:

| Case | Board entry path |
|------|------------------|
| Single pack | `nxt-config/board/<shortName>/entry.g` |
| 24 V | `.../motor-24v/entry.g` when `nxtBoardMotorVoltage == 24` |
| 48 V | `.../motor-48v/entry.g` when `nxtBoardMotorVoltage == 48` |

If the board pack has motor variants and `nxtBoardMotorVoltage` isn't 24 or 48, nothing loads and the console says so. If the entry it loads differs from the one expected for the short name and voltage, it logs a warning.

Machine must exist on SD: `0:/sys/nxt-config/machine/<id>/OVERVIEW.txt`.

## Pin maps and free pins

Each board ships `pinmap.json` (`assigned` + `free`) with human-readable labels from RRF pin names (e.g. Scylla `mist`, `coolant`, `aux0`–`aux2`, `probe`, `tool`; relay is **assigned gpOut P5**, not a free picker pin).

**Scylla probes:** pack `entry.g` loads toolsetter K1 (`PE_7`) and touch probe K0 (`PE_15`, P5) from voltage-specific `toolsetter.g` / `touchprobe.g`, unless overridden by `0:/sys/toolsetter.g` or `0:/sys/touchprobe.g`. Their polarity follows `nxtToolSetterInvert` and `nxtTouchProbeInvert` (Configuration → Invert pin), by default `!PE_7` and `PE_15` as in RRF-Configs; an override file sets its own. Speeds are nxt's: `F200:50` for both (touch probe `H2 … F200:50`). RRF-Configs' toolsetter has `F800:400`.

Configuration dropdowns list **free** named pins (Mist, Coolant, Aux, Probe, Toolsetter). Pins already assigned to another role or selected as **fans** are shown **disabled**. Clear a select to unassign. The motor/VFD relay pin is **not** in the gpOut picker — it is board-assigned gpOut P5 (see below).

### Scylla named outputs (board-owned)

Create order and preferred **gpOut** indices when the pin is **not** a fan ([`gpio.g`](../macros/nxt-config/board/scylla1_0_h723/gpio.g)). Aux0–2 are **24 V** rails (independent of motor pack voltage):

| Order | Pin | Preferred `M950 P` | Default role (null-only) |
|------|-----|--------------------|---------------------------|
| 1 | aux0 | P0 | `nxtAux1ID` (UI: Aux 0) |
| 2 | aux1 | P1 | `nxtAux2ID` (UI: Aux 1) |
| 3 | aux2 | P2 | `nxtAux3ID` (UI: Aux 2) |
| 4 | coolant | P3 | `nxtCoolantFloodID` |
| 5 | mist | P4 | `nxtCoolantMistID` |
| 6 | relay (`PD_5`) | P5 | `nxtRelayID` |

After create, [`gpio-role-defaults.g`](../macros/nxt-config/board/scylla1_0_h723/gpio-role-defaults.g) fills those globals **only when still null** (user-vars win). Relay is never created as a fan.

### Scylla assigned motor / VFD relay (gpOut P5)

Every Scylla motor pack creates the relay in [`gpio.g`](../macros/nxt-config/board/scylla1_0_h723/gpio.g):

```gcode
if { state.atxPowerPort == null }
    M950 P5 C"PD_5"
```

That is the onboard coil (`PD_5`, aliases `relay` / `relayctr`). It stays OFF until Status Activate (UI confirm → `M42 P5 S1`) or console [`M80.9`](../macros/utilities/M80.9.g).

The pack runs `estop.g` before `gpio.g`. When `estop.g` has set up the relay as RRF's ATX power port, as the RRF-Configs Safety Net does (`M81 C"relayctr"`), RRF can't share the pin: `gpio.g` skips P5, `gpio-role-defaults.g` leaves `nxtRelayID` alone, and nxt switches the relay with `M80` / `M81` ([#170](https://github.com/MillenniumMachines/MOS-nxt/issues/170)).

### UEB contact relay (optional)

For machines with a **Universal Electronics Box** contact relay on the Scylla **relay** pin. UEB is an enclosure name; the pin is always Scylla PD_5. There are two E-stop setups:

- **RRF-Configs Safety Net:** the `estop.g.example` and `trigger2.g.example` that come with an RRF-Configs config set up the relay as ATX power (`M81 C"relayctr"`), and `trigger2.g` runs `M81 M112`. Use them with that config, with or without the board pack.
- **Board pack relay (gpOut P5):** nxt ships the three files below. Its examples are named `nxt-*` so they don't replace the RRF-Configs files when the plugin is installed.

| Shipped template | Deploy to SD | Role |
|------------------|--------------|------|
| [`nxt-estop.g.example`](../macros/system/nxt-estop.g.example) | `0:/sys/estop.g` | E-stop contact 2 on `^PC6` → gpIn 0; `M581` fires trigger 2 |
| [`nxt-trigger2.g.example`](../macros/system/nxt-trigger2.g.example) | `0:/sys/trigger2.g` | `M42 P5 S0`, red LED, `M112` |
| [`nxt-relay.g`](../macros/system/nxt-relay.g) | *(plugin sys — no copy)* | Optional manual `M98`; **not** run from boot |

**Deploy:** copy `nxt-estop.g.example` to `0:/sys/estop.g` and `nxt-trigger2.g.example` to `0:/sys/trigger2.g`, verify `echo {sensors.gpIn[0].value}` (released = 0, pressed = 1; with another input or the other polarity, set it in Configuration → Machine Power), test E-stop **before** first motion. If your `trigger2.g` came from RRF-Configs, **replace it** too — its `M81` doesn't switch gpOut P5. Reboot loads `estop.g` in the board pack (before gpio), then gpio P5. Boot echoes a UEB hint when Machine Power is on; it does **not** open a Safety Check dialog.

**Do not block boot with M291 under `nxt.g`:** a blocking dialog keeps `config.g` → `nxt.g` open on the SD so DSF cannot overwrite `nxt.g` (same class of issue as an open forever-loop `daemon.g`). Arm only after boot returns.

**Runtime:** Enable **Machine Power** in Configuration (`nxtFeatureMachinePower`). After boot returns, the Status tab opens a **Vue** confirm once when the contactor is off; **Activate** sends `M80` when there's an ATX power port, otherwise `M42 P{nxtRelayID} S1` when that gpOut exists — not `M80.9`, so M291/M292 races cannot block arming and `nxt.g` stays free to update. Status **Deactivate** uses the same pattern with `M81` / `M42 … S0`. Console / CAM can still use [`M80.9`](../macros/utilities/M80.9.g) / [`M81.9`](../macros/utilities/M81.9.g).

**Power starts off.** On TeamGloomy firmware, RRF's ATX power state (`state.atxPower`) starts as on, and `M81 C"relayctr"` in `estop.g` doesn't change it. With Machine Power on, nxt sends a plain `M81` once after each start and when you turn the feature on ([`nxt-power-boot.g`](../macros/system/nxt-power-boot.g)), so `M80.9` and Status show the power as off and ask for it. Duet boards report the pin itself, so nxt leaves them alone ([#188](https://github.com/MillenniumMachines/MOS-nxt/issues/188)).

`M80.9` refuses if the feature is off or the E-stop is pressed. Configuration → Machine Power sets the E-stop input (`nxtEstopInput`, -1 for none) and what it reads while pressed (`nxtEstopPressed`). The default, gpIn 0 reading 1, is the input in `nxt-estop.g.example`. RRF-Configs `estop.g` files that use `M950 J1` need gpIn 1 there. When the input isn't set up, `M80.9` and Status say so and still arm ([#180](https://github.com/MillenniumMachines/MOS-nxt/issues/180)). With the board pack relay, DWC’s built-in ATX panel does **not** appear (no `state.atxPowerPort`).

Configuration reserves coolant/aux when `nxtRelayID` is set or there's an ATX power port. Without an ATX power port, Save fills in `nxtRelayID=5` on a Scylla and gpio-role-defaults fills 5 when still null. With one, Save clears a 5 it filled in before.

**Fans:** `global.nxtBoardFanPins` lists aliases created as `M950 F` instead of `M950 P`. Default when null: always **`aux1`** (PA_5, any motor voltage — matches the UEB wiring guide; change to `aux0` in Configuration if your fan is on PA_4). Persist as a CSV string (`"aux0"` / `"mist,aux1"`); explicit none is `""`. Legacy single-pin vectors still work at boot. Hold-to-test uses `M106` for fan-mode pins and `M42` for gpOut roles — **not** the motor relay.

### Scylla RS485 (PA9 / PA10)

Onboard RS485 A/B is USART1: TX=`PA_9` (`tx1`, `rs485a`), RX=`PA_10` (`rx1`, `rs485b`). This is **`serial.aux`**, not the screen header. On RRF 3.7.x the first UART is **P2** (P0/P1 are USB CDC). ArborCTL Apply issues `M575 P2 … S7` for VFD Modbus. Keep `arborctlDaemonEnabled` true and prefer `M3.9`/`M5.9` for spindle start/stop; Huanyang needs keypad `PD001=2` / `PD002=2` then a VFD power-cycle after Apply.

Firmware must assign `serial.aux.rxTxPins={A.10, A.9}` (Team Gloomy `{RX, TX}` order) in `rrfboot.txt` / SD **`0:/sys/board.txt`**. Pin names already exist in the board pin table; without that assignment `M260.1` reports Modbus not set. Do **not** retarget [`uart.g`](../macros/nxt-config/board/scylla1_0_h723/uart.g) — that file is the accessory UART only.

nxt ships a vendored [`board.txt`](../macros/nxt-config/board/scylla1_0_h723/board.txt) in the Scylla board pack (`0:/sys/nxt-config/board/scylla1_0_h723/board.txt` after plugin install). Configuration → **Apply platform sys files** copies it to **`0:/sys/board.txt`** (alongside homing). A **reboot** is required before `serial.aux` / Modbus pins take effect. Plugin ZIP install alone does not overwrite root `board.txt`.

### Scylla UART header (PD8 / PD9)

Firmware `serial.aux2`: TX=`PD_8` (`tx3`), RX=`PD_9` (`rx3`). [`uart.g`](../macros/nxt-config/board/scylla1_0_h723/uart.g) issues `M575` when `nxtUartDevice` ≠ 0 (0=off, 1=PanelDue, 2=BTT TFT, 3=pendant). On RRF 3.7.x nxt uses **P3** for aux2 (verify on hardware). One primary device in UI; further devices can daisy-chain on the same TX/RX later. RS485 VFD traffic belongs on PA9/PA10 (P2), not this header.

### Scylla A axis (fourth / rotary)

| Item | Scylla mapping |
|------|----------------|
| Physical driver | Drive **3** (4th TMC5160; `M569.9 P0.3` sense already in `drives.g`) |
| Endstop min | `D.15` / `amin` (PD_15) |
| Endstop max | `D.13` / `amax` (PD_13) |
| Board fragment | `nxt-config/board/scylla1_0_h723/axis-a.g` |

**Enable:** Configuration → **Fourth Axis (A / Rotary)** → enable `nxtFeatureFourthAxis` → **Save**, then reboot with board bootstrap. MOS import may also set the flag from `mosFAE`.

**MosFourthAxis on boot:** When the feature flag is on, generated [`nxt-plugin-init-dispatch.g`](../dist/generate-plugin-dispatchers.sh) runs `plugins/mos-fourth-axis/mos-fourth-axis-init.g` → `mos-fourth-axis.g` (same catalog pattern as ArborCTL). Missing macros do not fail nxt boot (`failureMode: soft`).

**Still from MosFourthAxis:** steps/° (`M92 A` / `M4806`), soft limits, speeds, and `homea.g`. `rotary-plugin-config.g` is loaded from that bootstrap; mapping (`M584` / `M574` / `M569`) is skipped when Scylla `axis-a.g` already mapped A. Do **not** also `M98` it from `config.g`.

## Opt-in, opt-out, manual override

- **Off (the default):** the machine's own `config.g` sets up the board and the machine, as an RRF-Configs zip's config does. Leave it Off there: loading the packs on top of a full config clashes (pins already in use, different directions and speeds).
- **Auto load:** for a `config.g` that leaves the board and machine to nxt (see [Installation](../README.md#letting-nxt-set-up-the-board-and-machine-packs)). Configuration → bootstrap **Auto** → **Save** (creates `nxt-board-bootstrap.requested`, and sets `nxtBoardBootstrapMode=auto`). The pack loader also runs when mode is **auto** even if the sentinel file is briefly missing after M999 (then recreates it).
- **Hard disable:** create `0:/sys/nxt-board-bootstrap.skip` (pack never loads while skip exists).
- **Manual chain:** add `0:/sys/nxt-user-board.g`; the loader runs this file and returns. See `macros/system/nxt-user-board.g.example`.

## DWC UI

The Configuration panel:

- Lists platforms from `nxtConfigManifest.json` (directory-driven).
- Shows deployable `0:/sys/` files and board `entry.g` paths for the selected platform.
- **Save Configuration** — persists globals + bootstrap sentinel sync.
- **Check SD board packs** — compares manifest to on-SD tree.
- **Apply platform sys files** — homing macros (see [NXT_BOARD_HOMING.md](NXT_BOARD_HOMING.md)).

Path previews use `ui/src/utils/nxtBoardManifest.ts`, aligned with the firmware resolver.

## Adding a new platform

1. **New board:** `macros/nxt-config/board/<shortName>/` with `entry.g`, `pinmap.json`, fragments.
2. **New machine:** `macros/nxt-config/machine/<id>/` with `entry.g`, homing macros, `sys-deploy-manifest.txt`.
3. Run `node dist/generate-nxt-config-manifest.mjs`.
4. Reinstall plugin ZIP.

## References

- [plugin-spec.md](plugin-spec.md)
- `macros/nxt-config/board-pack-index.txt`
- `macros/nxt-config/ATTRIBUTION.txt`
