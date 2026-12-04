; nxt-cal-apply.g
; Re-apply steps/mm (M92) and backlash (M425) saved by the Calibration panel.
; nxt-user-vars.g holds them as nxtCalSteps / nxtCalBacklash: {X, Y, Z, A}, null = not calibrated.
; Both are declared on use (Save ensure-set), so either may be missing.
; nxt.g calls this after config.g, the board/machine pack and plugin init, so the saved values
; win over M92 / M425 set there. nxt-user-overrides.g still runs after it.
; Custom keeps its own store (nxtCustom*Steps / *Backlash in the generated pack overlays).
; M92 / M425 ignore axis letters the machine doesn't have.

var calSteps = { exists(global.nxtCalSteps) && global.nxtCalSteps != null }
var calBacklash = { exists(global.nxtCalBacklash) && global.nxtCalBacklash != null }
if { !var.calSteps && !var.calBacklash }
    M99

if { exists(global.nxtPlatformProfile) && global.nxtPlatformProfile == "custom" }
    echo "nxt: Custom platform uses its Configuration steps/backlash; nxtCalSteps / nxtCalBacklash not applied"
    M99

if { exists(global.nxtCalSteps) && global.nxtCalSteps != null }
    if { #global.nxtCalSteps >= 4 }
        if { global.nxtCalSteps[0] != null }
            M92 X{global.nxtCalSteps[0]}
        if { global.nxtCalSteps[1] != null }
            M92 Y{global.nxtCalSteps[1]}
        if { global.nxtCalSteps[2] != null }
            M92 Z{global.nxtCalSteps[2]}
        if { global.nxtCalSteps[3] != null }
            M92 A{global.nxtCalSteps[3]}
            ; MosFourthAxis' M4800 copied the pack's A steps earlier in boot
            if { exists(global.rotaryAStepsPerMm) && #move.axes > 3 }
                set global.rotaryAStepsPerMm = move.axes[3].stepsPerMm
        echo "nxt: applied calibrated steps/mm (nxtCalSteps)"
    else
        echo "nxt: nxtCalSteps needs 4 values {X, Y, Z, A}; not applied"

if { exists(global.nxtCalBacklash) && global.nxtCalBacklash != null }
    if { #global.nxtCalBacklash >= 4 }
        if { global.nxtCalBacklash[0] != null }
            M425 X{global.nxtCalBacklash[0]}
        if { global.nxtCalBacklash[1] != null }
            M425 Y{global.nxtCalBacklash[1]}
        if { global.nxtCalBacklash[2] != null }
            M425 Z{global.nxtCalBacklash[2]}
        if { global.nxtCalBacklash[3] != null }
            M425 A{global.nxtCalBacklash[3]}
        echo "nxt: applied calibrated backlash (nxtCalBacklash)"
    else
        echo "nxt: nxtCalBacklash needs 4 values {X, Y, Z, A}; not applied"
