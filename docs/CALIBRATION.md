# Calibration

Calibration sets three things on each axis:

- **Steps/mm** (`M92`): how far the axis moves for each motor step. If it's off, every size you cut or probe is off by the same percentage.
- **Backlash** (`M425`): play in the drive that shows when an axis changes direction. Compensation adds a small extra move at each reversal.
- **Probe deflection** (`nxtProbeDeflection`, X and Y): how far the touch probe's tip moves before it triggers. Probing cycles add it back, so sizes and edges come out right.

Everything is done in nxt's **Calibration** tab. Each step shows the old and new values before anything changes on the machine, and nothing is kept until you **Save**.

The first part of this page is the procedure. Then [Why it works](#why-it-works), and a [Reference](#reference) for the macros, globals and saving.

## What you need

- The touch probe set up: its tip radius entered in Configuration, and the datum set (step 0 below; see [TOOLSETTING.md](TOOLSETTING.md)).
- A **1-2-3 block**, clean, on a clean part of the bed. A magnet or a light clamp to hold it is good practice.
- For backlash: a **dial or digital indicator** on a magnetic base (or a clamp). One that reads to 0.01 mm is enough. Without one, skip step 1: the rest works without it.
- Optional: your block's sizes measured with a micrometer. The nominal sizes (25.4, 50.8, 76.2 mm) are fine for most machines; measured sizes only matter near full travel. Don't enter sizes measured with calipers: they're rated about ±0.02 mm, worse than the block itself.
- Run the machine for 15–20 minutes first, without cutting, so it's warm.

## The order

| Step | What it sets | Needed? |
|---|---|---|
| 0. Setup | Probe datum, probe loaded | With the touch probe on |
| 1. Backlash (indicator) | Backlash X, Y, Z | Optional |
| 2. Steps/mm and probe deflection (1-2-3 block) | Steps/mm X, Y; deflection X, Y | Position 1 is needed with the touch probe on; position 2 for steps/mm |
| 3. Z steps/mm | Steps/mm Z | Optional |
| 4. Check and save | | Save is needed to keep anything |

Do them in this order. The probe deflection depends on the backlash compensation and the steps/mm it was measured with, so backlash comes first, and step 2 measures steps/mm and deflection together.

**Re-measure rule:** if X or Y steps/mm or backlash change after the deflection was measured (here, by typing a value, or by editing `config.g`), the deflection is out of date. The panel says so, Save waits, and a job start echoes a warning. Measure the block in position 1 again.

## The machine values table

The table at the top of the tab shows each axis's steps/mm (with the platform's nominal value), backlash and probe deflection, each with its state:

- **From config.g**: the value the machine started with.
- **Applied, not saved**: changed in this session, by the panel or by an `M92` / `M425` sent by hand since the machine started, whichever came last. It's lost at the next restart unless you Save, and Save keeps it.
- **Saved**: matches what Save stored.
- **Out of date** (deflection only): steps/mm or backlash changed since it was measured.
- **Not measured** (deflection only): still unset or the factory zero.

Under the table, a line shows the steps/mm and backlash the deflection was measured with. Deflections set before nxt kept track of this show "Not recorded" until you measure position 1.

Next to Save, the panel lists what's applied but not saved yet.

### Typing a value

Select any value in the table to type one you measured another way, for example on a machine without a touch probe. It opens the same change card as a measurement (now, new, change, the nominal value) and goes the same way: Apply, then Save. Typed values get the same warnings as measured ones. Only values RRF rejects are refused: steps/mm of 0 or less, and negative backlash.

- A typed X or Y steps/mm or backlash marks the deflection out of date, as a measured one does.
- A typed deflection is recorded as right for the machine as it is now: the live steps/mm and backlash become its basis.

## Step 0: Setup

Turn on the touch probe and the toolsetter in Configuration first: datum setup needs both on. They don't need a deflection or a position yet, that's what Calibration measures.

With the touch probe or the toolsetter on, a checklist shows what's ready. Red items stop datum setup or Enable Probe until they're fixed; amber items are warnings.

1. **Run datum setup (`M5016`)** if the datum isn't set. The toolsetter and the reference surface are measured; see [TOOLSETTING.md](TOOLSETTING.md).
2. **Enable Probe**: the machine raises Z to its maximum and loads the probe tool. After loading, the probe is measured on the reference surface (`G6511`).
3. **Save datum** keeps the datum. (It's saved with the calibration too.) You can do this before the deflection is measured.

Steps 2 to 4 need the probe loaded and the datum set; their buttons stay disabled until then.

### When the prompts get stuck

If datum setup or Enable Probe works on one machine but stops on another, it's usually the configuration, a sensor or the DWC version:

1. Clear every red item in the checklist. Press the probe tip and the toolsetter platen: the checklist needs to see each input change, not just its ID.
2. Print the values from the console:

```text
echo {"TP=" ^ global.nxtFeatureTouchProbe ^ " TS=" ^ global.nxtFeatureToolSetter}
echo {"probeTool=" ^ global.nxtProbeToolID ^ " touchK=" ^ global.nxtTouchProbeID ^ " setK=" ^ global.nxtToolSetterID}
echo {"setterPos=" ^ global.nxtToolSetterPos}
echo {"refPos=" ^ global.nxtTouchProbeRefPos}
echo {"delta=" ^ global.nxtDeltaMachine ^ " virtual=" ^ global.nxtProbeVirtualTsZ}
echo {"tcState=" ^ global.nxtToolChangeState ^ " tcCancel=" ^ global.nxtToolChangeCancelled}
echo {sensors.probes[global.nxtTouchProbeID].value[0]}
echo {sensors.probes[global.nxtToolSetterID].value[0]}
```

3. Use a plugin ZIP built for the DWC version the machine runs.
4. If the status stays at "Changing Tool" with `nxtToolChangeState` null, send `M999`.

Prompts use DWC's own dialog. On a standalone board (no SBC), nxt makes `M292` not wait for a reply, so one prompt after another doesn't hang (see [UI_IMPLEMENTATION.md](UI_IMPLEMENTATION.md#standalone-no-sbc-m292-must-not-await-replies)).

## Step 1: Backlash, with a dial or digital indicator

Optional, one axis at a time. If you do it, do it before step 2.

**Set up X or Y:**

1. Move the axis to the middle of its travel, or where you cut most.
2. Fix the indicator so it can't move, with its tip on a flat face square to the axis: for example, its base on the bed and its tip on the collet nut or the flat of a pin in the collet. Press the tip in to about the middle of its travel. The dial must stay in contact for the whole test.
3. In the panel, choose the axis and which side of the face the indicator is on (+X side or −X side, for example).

**Set up Z:** hold the indicator in its stand, clear of the bed, with its tip pointing up at the underside of the collet nut, pressed in to about the middle of its travel. Or clamp it to the spindle with its tip pointing down at the bed or the top of a block. Either way, Z has no side to choose.

**Measure:** press **Measure X backlash** (or Y, Z). The machine:

1. Asks you to check the indicator is set (you can still jog here). Cancel stops before anything changes.
2. Turns that axis's backlash compensation off for the test.
3. Asks you to zero the indicator. The result doesn't depend on where it's zeroed; this only keeps the readings small.
4. Three times: moves 2 mm away and back, and asks for the reading; then 2 mm the other way and back, and asks again. Type the reading in mm with its sign. A digital indicator shows the sign; on a dial, use minus for the other side of 0, the same way every time, including for **Check**. If a digital indicator's last digit flickers between two values, type the one it shows most. All moves are at 300 mm/min.
5. Puts the compensation back as it was.

The compensation is put back whatever happens: Cancel at any prompt, an error, or the end of the test. If the macro stops some other way, the panel sends it again.

**What you'll see:** "X backlash 0.073 mm (3 pairs, 0.07 to 0.08). Compensation now: 0.070 mm." Below it, a card with the old and new value. **Apply** sets the new value (`M425`, that axis only); it isn't kept until you Save.

**Check:** without moving the indicator, press **Check X backlash**. It runs the same test with the compensation on. It passes when the pairs average under 0.005 mm. On an indicator that reads to 0.01 mm, that means at most one pair in three reads 0.01 apart; more means the compensation is off by about 0.01 mm.

- **Passed:** done.
- **Too small** or **too large:** the panel says which and proposes a value (the one you applied, plus or minus what's left). Apply it and check again.
- **Can't tell which way:** measure again.

**Warnings:**

- "The pairs differ by …": the readings don't agree. Check that the indicator and its stand are rigid, then measure again.
- "Some pairs read negative and some positive": something moved, or the tip isn't square to the face.
- "That's a lot of backlash" (more than 0.05 mm): check the screw's nut, bearings, coupler and mounting before you rely on compensation. Compensation corrects lost motion at reversals, not play under cutting load.

Optional: measure again near one end of the axis. If the two differ by more than 0.02 mm, the screw or nut is worn in one place. `M425` holds one value per axis, so use the mean.

## Step 2: Steps/mm and probe deflection, with the 1-2-3 block

The probe measures the block twice, turned a quarter turn in between. The block stands **on its side**: on one of its 1 × 3 inch faces, so it's 2 inches tall.

- **Position 1:** the 3-inch side along X, the 1-inch side along Y.
- **Position 2:** turned a quarter turn where it is: the 1-inch side along X, the 3-inch side along Y.

**Before you start:**

- Wipe the block and the bed. A speck under the block changes the sizes by hundredths, and positions 1 and 2 are separate placements, so that goes into steps/mm. To check, measure position 1, lift the block, put it back and measure again: the sizes should agree within 0.02 mm. Common probes are rated 0.01 mm a touch, so more than that is the seating.
- Keep the probe's feeds inside its rating. The common PGFUN probe is rated 50–200 mm/min; nxt's board files use 200 for the first touch and 50 for the touches that measure (`M558 … F200:50`).
- The deflection holds for the probe as it's fitted now. Centre the stylus if you can, mark the angle you fit the probe at, and fit it the same way for jobs. On the bench, a tip 0.25 mm off centre changed the sizes by up to 0.06 mm as the probe was turned.

For each position, move the probe over the middle of the block, up to 20 mm above it: within about 2 mm across the block and 4 mm along it. Then press **Measure position 1** (or 2). The probe touches the top 3/8 in (9.5 mm) across the block from where you started: in front of the middle in position 1, left of it in position 2. A holed block's holes run down the middle of each face, however they're spaced along it, so this misses them. It then measures each side with 3 touches, 4 mm below the top (`M5017`, which runs `G6503`), and backs off slowly after each one so the block isn't shaken. That keeps the ball above the chamfers of a holed block's side holes in either position.

**Position 1 is needed** while the touch probe is on: it gives the deflection that jobs check for. **Position 2** is needed for steps/mm.

**What you'll see:** the sizes for each position, then a card of proposed changes, one row each for steps/mm X and Y and deflection X and Y, with old value, new value and the change.

- Each row has a tick box. **Apply selected** changes only the ticked rows, then clears positions 1 and 2, so the same result can't be applied twice.
- A steps/mm change under 0.02% starts unticked: "Under 0.02%: no change needed." That moves a 100 mm part by less than 0.02 mm, about the most these machines hold. Tick it to apply it anyway.
- If you untick an axis's steps/mm, its deflection is worked out for the steps/mm it keeps.
- If you tick an axis's steps/mm but untick its deflection, the card warns that the deflection will be out of date.
- With only position 1 measured, the card offers the deflection on its own, worked out as if the current steps/mm were right.

**Warnings and refusals:**

| Message | What to do |
|---|---|
| "G6512: Probe failed to trigger" or "G6550: Protected move failed - target position not reached …" while measuring a position | Usually the block isn't turned the way the button says, or it's lying flat. Set it up and measure again. |
| "Position 2: X measured 76.1 mm, expected about 25.4. Is the block in position 2?" | A size is more than 0.5 mm off: check the position and the block's sizes under Advanced. |
| "That's a 1.2% change to Y steps/mm, more than calibration should need." | Check the block positions and the microstepping before you apply it. |
| "… too much for calibration" (over 3%) | Refused. Check the block positions, the microstepping and the drive, then measure again. |
| "… more than 1% from the nominal 800" | Check the microstepping and the screw lead. |
| "Probe deflection X comes out negative" | The block measured larger than its size. Check the block's sizes under Advanced and the tip radius in Configuration. |
| "Probe deflection … is too large to be deflection" (over 0.5 mm) | Usually the tip's diameter was entered as its radius in Configuration. |
| "Steps/mm, backlash or probe deflection changed between positions 1 and 2" | Measure both positions again. |

If a measurement stops with "Is the block in position …?" or any other error, nothing has changed. M5017 doesn't look for a block that isn't turned, or is lying flat: on a holed block, any spot it could look at beside the block may be over a hole. The probe's moves stop as soon as it touches, though, so such a block stops at the first move that comes down on it, or a side touch finds nothing within its 5 mm reach. Either way, check the position and measure again.

## Step 3: Z steps/mm

Optional. Leave the block in position 1, move the probe over its middle as for position 1, and press **Measure Z**. The probe finds the middle with one touch on each side, which is quicker than position 1's three. Then it touches the bed 30 mm in front of the block, at its middle and 20 mm either side, and the block's top 12.7 mm either side of the middle, 3/8 in in front of it, off the holes. The difference is the block's 2-inch height. The machine asks before it goes down to the bed: the probe's body must clear the block. The bed must be flat, hard and clean there, with no slot, and the block must sit flat on it. If the bed touches, or the top touches, differ by more than 0.05 mm, it stops.

The card shows the old and new Z steps/mm. The same 0.02% "no change needed" rule applies.

## Step 4: Check and save

1. **Measure position 1 again.** Both sizes should read 76.20 and 25.40 mm (or your block's measured sizes) within 0.02 mm. This confirms the new values took effect and the block didn't move. It can't show an error in the block's own sizes: calibration makes the block read the sizes it was given. If a size is off, measure positions 1 and 2 again in step 2.
2. **Optional: the far corner.** Move the block, still in position 1, to the far corner of the bed and measure it there. The sizes should match within 0.02 mm. If one doesn't, the screw's lead isn't quite even along the travel. That's common, and one steps/mm value averages it: nothing to change. Save works either way.
3. **Check the probe's repeatability** (`M6523 B0 C10`): 10 touches on the reference surface; the range should be 0.01 mm or less, the rating of common probes. From the console, `M6523 B1 C10` does the same on the toolsetter. See [GCODE.md](../GCODE.md#m6523-probe-cycle-output-calibration-repeatability).
4. **Save.** Saved values are applied at every start, over the values in `config.g` (see [Saving](#saving)).

Save calibration waits while the touch probe is on and the deflection is unset or out of date. Step 0's Save datum only waits for one that's out of date.

The panel keeps its measurements while you switch tabs. A Save clears them.

## A axis

Shown only when the MosFourthAxis plugin is installed and the machine has an A axis. Unchanged by this procedure.

| Macro | Role |
|---|---|
| `M4912` | Y flatness and tilt on the rotary |
| `M4910` | Probe the rotary's Y centre |
| `M4807 W…` | Optional: set the stored Y centre as Y0 in a workplace |
| `M4806 V…` | Apply A steps/mm (`M92 A` and `rotaryAStepsPerMm`) |

## Why it works

Notation: b = backlash; δ = the probe's physical trigger deflection; D = the configured deflection; k = true steps/mm ÷ set steps/mm, so a measured length is k × the true length; W = a block size.

### Backlash needs an indicator

- The machine reports the commanded position. With backlash, the carriage lags b/2 behind it, in the direction of travel.
- A touch probe always triggers while moving toward the face, so the face's trigger position is the same whatever the axis did before. A probe can't see backlash on one face; moving away and probing the same face again reads about 0.
- Reading an indicator at the same commanded position after arriving from each side gives two readings that differ by b. Both legs are the same length, so steps/mm cancels, and it doesn't matter where the indicator was zeroed. Compensation is off during the test, so a test run with compensation on can't replace the value with what's left over.

### Steps/mm and deflection from the block

With tip-radius and deflection compensation on, an outside size reads S = k·W − E, with E = b + 2(δ − D), plus any tip-radius error. Backlash looks exactly like deflection in a size, which is why D depends on the backlash compensation.

One size can't separate k from E; two outside sizes along the same axis, probed the same way, can:

- k = (S₁ − S₂) / (W₁ − W₂), so new steps/mm = steps/mm when measured × k.
- E = k·W − S, and new D = D when measured + E/2, averaged over the two positions.

Backlash and tip-radius errors are the same in both sizes and cancel in k. That's why step 2 works before anything else is calibrated, and why the result is worked out from the steps/mm, backlash and D in effect when the block was measured, never from the live values.

On its side, the block gives each axis its 3-inch and 1-inch sizes: a 50.8 mm baseline, twice that of the block lying flat (3 and 2 inches), which halves the error from the block's own tolerance.

With only position 1, D = D when measured + (W − S)/2, which assumes the current steps/mm are right. For an axis whose steps/mm row is unticked, the card uses this sum averaged over both positions: the machine keeps its old scale, so D must match it.

D absorbs half the backlash (D = δ + b/2 makes sizes right). When `M425` changes, the right D changes by −Δ`M425`/2, and when steps/mm changes, a D from position 1 alone no longer fits. Hence the out-of-date rule: steps/mm differing by more than 0.01%, or backlash by more than 0.002 mm, from what the deflection was measured with.

### How precise it is

The Milo family holds about ±0.02–0.03 mm at best, and most machines a little worse. Calibration keeps its own errors inside that.

- The probe: common ones (PGFUN and similar) are rated 0.01 mm a touch. With 3 touches averaged per face, the difference between the long and short sizes repeats to about ±0.01 mm, ±0.02% over 50.8 mm. On the bench, sizes repeated within 0.003–0.007 mm, better than the rating.
- The block's tolerance (typically ±0.005 mm per size): about ±0.02% with nominal sizes, which repeats don't reduce. Sizes measured with a micrometer halve it, which only pays near full travel. Calipers (about ±0.02 mm) make it worse, not better.
- So a change under 0.02% is within what the probe and block can tell, and isn't worth applying. Position 1 again and the far corner flag at 0.02 mm (the far corner: about 0.08 mm over 300 mm), for the same reason.
- The result is the screw's lead over 50.8 mm. A screw's lead varies along its travel, which one `M92` value can't fix; the far-corner check shows it.

## Reference

### Macros

| Macro | What it does |
|---|---|
| `M5014 X0\|Y0\|Z0 D±1 [L] [R] [F] [V1]` | Backlash with an indicator (step 1). See [GCODE.md](../GCODE.md#m5014-backlash-with-a-dial-or-digital-indicator). |
| `M5017 P1\|P2 [Z1] [B]` | The block on its side (steps 2–4). See [GCODE.md](../GCODE.md#m5017-the-1-2-3-block-for-stepsmm-and-deflection). |
| `G6503 S1 …` | Rectangle block, sizes only: no result slot, no workplace. `M5017` uses it. |
| `M5016` | Datum setup (step 0). |
| `G6511` | Probe on the reference surface after loading. |
| `M6523` | Probe repeatability. |
| `M4005` / `M4006` | Job start: with the touch probe on, `M4006` stops a job if the deflection is unset, and echoes a warning if it's out of date. |

### Globals

| Global | Holds | Saved |
|---|---|---|
| `nxtProbeDeflection` | `{X, Y, 0}` mm | Yes |
| `nxtProbeDeflectionBasis` | `{steps/mm X, Y, backlash X, Y}` the deflection was measured with; null if not recorded | Yes |
| `nxtCalSteps`, `nxtCalBacklash` | `{X, Y, Z, A}`, null for an axis not calibrated (not Custom) | Yes |
| `nxtCustom{X,Y,Z,A}Steps`, `…Backlash` | Custom platform's values | Yes |
| `nxtCalBlockMm` | The block's measured sizes `{1 in, 2 in, 3 in}`; null = nominal | Yes |
| `nxtCalBacklashMeas` | `M5014`'s last result `{axis, backlash, mean, min, max, verify, M425 before}` | No |
| `nxtCalBlockMeas` | `M5017`'s last result `{position, X size, Y size, steps/mm X, Y, Z, M425 X, Y, deflection X, Y, top Z, bed Z}` | No |
| `nxtProbeBlockSize` | `G6503`'s last measured size `{width, height}` | No |

The result globals are declared null at boot and filled by the macro. The panel clears a result global before running the macro and waits for the new value, so an old result can't be read as new.

### Saving

Save writes `nxt-user-vars.g`: the deflection and its basis, the block sizes, the datum (`nxtTouchProbeRefPos`, `nxtToolSetterPos`, `nxtDeltaMachine`, `nxtProbeVirtualTsZ`), and the steps/mm and backlash applied in this session.

- **Custom platform:** steps/mm and backlash go to `nxtCustom*Steps` / `nxtCustom*Backlash`, and Save regenerates the pack overlays (`steps.g`, `drives-overlay.g` with `M425`). Save also sets them live, so the Configuration tab's Custom fields pick them up (a field you've edited since keeps your edit), and a later Configuration Save doesn't write the old values back.
- **Other platforms** (`v1.5`, `v1.6`, `v2.0-milo`, `v2.0-miley`, or no pack): steps/mm and backlash go to `nxtCalSteps` / `nxtCalBacklash`. Save merges this session's values into the saved ones, so axes can be calibrated one at a time. `nxt.g` runs `nxt-cal-apply.g` near the end of boot, after `config.g` (and `user-config.g`), the board and machine pack and plugin init, so **the saved values override `M92` / `M425` set there**. `nxt-user-overrides.g` still runs after it.
- To go back to the machine config's values on a non-Custom platform, run `set global.nxtCalSteps = null` (or `nxtCalBacklash`), then **Save** in Configuration.

A deflection imported from MillenniumOS (`mosTPD`) has no basis: it was measured on another setup.

### Panel session

The panel keeps its progress in DWC's plugin settings (`nxtCalSession`, version 2): the open step, the backlash axis and indicator side, the measurements, and the values applied but not saved. A version 1 session from an earlier release keeps only its applied values and the A axis fields. Save clears the measurements and applied values.

### Sources

- Buildbotics, [Measuring backlash on a CNC machine](https://buildbotics.com/measuring-backlash-on-a-cnc-machine/): the two-sided dial method.
- Centroid, [TB037 Measuring backlash](https://centroidcnc.com/dealersupport/tech_bulletins/uploads/37.pdf): compensation off during the test, a slow fixed feed, a check with the value entered.
- JLCCNC, [CNC backlash guide](https://jlccnc.com/blog/cnc-backlash-guide): warm-up, the 0.05 mm limit for compensation, measuring at more than one position.
- Blecha et al., "Capability of measurement with a touch probe on CNC machine tools", *Measurement* 195 (2022) 111153, [doi:10.1016/j.measurement.2022.111153](https://doi.org/10.1016/j.measurement.2022.111153): don't apply a change smaller than the measurement's uncertainty; scale errors grow with length and vary along the travel.
