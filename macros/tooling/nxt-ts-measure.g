; nxt-ts-measure.g — INTERNAL (tpost, G37): measure the current tool on the toolsetter
;
; Z max, then over the pad, then a fast seek and a slow confirm down from there, the rim of a tool
; wider than the pad (nxt-ts-large-tool.g), and back up to machine Z0 over the pad. The tool only
; moves sideways at Z max, so it clears the setter whatever its length.
;
; The caller stops the spindle (G27 Z1) and checks nxtToolSetterPos (X, Y, Z) and nxtToolSetterID.
; Result: global.nxtLastProbeResult = machine Z where the tool triggers the setter (its lowest
; point), or null if there isn't 5 mm of Z travel below the pad (nothing has moved then).

if { !inputs[state.thisInput].active }
    M99

set global.nxtLastProbeResult = null

var tsX = global.nxtToolSetterPos[0]
var tsY = global.nxtToolSetterPos[1]
var tsZ = global.nxtToolSetterPos[2]
var tsTravel = { exists(global.nxtToolSetterProbeTravelMm) && global.nxtToolSetterProbeTravelMm > 0 ? global.nxtToolSetterProbeTravelMm : 80.0 }
var tsProbeTargetZ = { var.tsZ - var.tsTravel }
if { var.tsProbeTargetZ < move.axes[2].min }
    set var.tsProbeTargetZ = { move.axes[2].min }
var tsProbeTravelAvail = { var.tsZ - var.tsProbeTargetZ }
if { var.tsProbeTravelAvail < 5.0 }
    echo "nxt-ts-measure: not enough Z travel below platen"
    M99
var tsSamplesRaw = { exists(global.nxtToolSetterInnerSampleCount) && global.nxtToolSetterInnerSampleCount > 0 ? global.nxtToolSetterInnerSampleCount : global.nxtProbeInnerSampleCount }
var tsSamples = { var.tsSamplesRaw < 2 ? 2 : var.tsSamplesRaw }
; Platen default 0.02 mm — do not inherit touch-probe 0.0075 unless override is set
var tsTol = 0.02
if { exists(global.nxtToolSetterMaxSampleSpreadMm) }
    if { global.nxtToolSetterMaxSampleSpreadMm >= 0 }
        set var.tsTol = { global.nxtToolSetterMaxSampleSpreadMm }
var tsHasOuterRetries = { exists(global.nxtToolSetterSampleOuterRetries) && global.nxtToolSetterSampleOuterRetries >= 0 }
var tsOuterRetries = { var.tsHasOuterRetries ? floor(global.nxtToolSetterSampleOuterRetries) : global.nxtProbeSampleOuterRetries }
var tsRoughSpeed = { sensors.probes[global.nxtToolSetterID].speeds[0] }
var tsFineSpeed = { sensors.probes[global.nxtToolSetterID].speeds[1] }
if { var.tsFineSpeed == var.tsRoughSpeed }
    set var.tsFineSpeed = { var.tsRoughSpeed / 5 }
; G6512's Z result is the hit plus the tool's length offset (nxt-wcs-z-from-hit.g). tpost has
; zeroed the offset; G37 keeps it until the new one is known, so take it off here.
var tsL1 = { tools[state.currentTool].offsets[2] }

; XY only after Z max (omit-Z after G38 is unsafe)
G53 G0 Z{move.axes[2].max}
G53 G0 X{var.tsX} Y{var.tsY}
echo "nxt-ts-measure: Toolsetter fast seek"
G6512 Z{var.tsProbeTargetZ} I{global.nxtToolSetterID} F{var.tsRoughSpeed} R1 L0 O0
echo "nxt-ts-measure: Toolsetter slow confirm"
G6512 Z{var.tsProbeTargetZ} I{global.nxtToolSetterID} F{var.tsFineSpeed} R{var.tsSamples} L{var.tsTol} O{var.tsOuterRetries}
var zAct = { global.nxtLastProbeResult - var.tsL1 }
; A tool wider than the pad may be lowest at its rim: probe around it, and if the rim is
; lower, repeat the slow confirm there (nxt-ts-large-tool.g leaves the tool above that point)
M98 P"nxt-ts-large-tool.g" X{var.tsX} Y{var.tsY} Z{var.zAct} F{var.tsFineSpeed}
if { global.nxtTsRimXY != null }
    echo "nxt-ts-measure: Toolsetter slow confirm at the rim"
    G6512 Z{var.tsProbeTargetZ} I{global.nxtToolSetterID} F{var.tsFineSpeed} R{var.tsSamples} L{var.tsTol} O{var.tsOuterRetries}
    set var.zAct = { global.nxtLastProbeResult - var.tsL1 }
M98 P"nxt-g38-cancel.g"
; Raise to machine Z0 off the platen before G10 / dialogs
G90
var tsHasA = { #move.axes > 3 }
if { var.tsHasA }
    var tsA = { move.axes[3].machinePosition }
    G53 G0 X{var.tsX} Y{var.tsY} Z0 A{var.tsA}
else
    G53 G0 X{var.tsX} Y{var.tsY} Z0
M400
echo "nxt-ts-measure: raised to machine Z0 off toolsetter"

set global.nxtLastProbeResult = { var.zAct }
