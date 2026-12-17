; G6512.g: SINGLE-AXIS PROBING
;
; Deflection/tip compensation + optional multi-sample repeatability.
; X/Y: tip radius + deflection → surface. Z: raw trigger, then L1-normalized L2 Z.
; A: raw trigger, no diveHeight backoff (rotary; those distances are millimetres).
; Touch probe IDs: probe feeds clamped to ≤200 / ≤50 mm/min (G6511 caps).
; Defaults: macros/system/nxt-vars.g (Probe repeatability).
; When nxtProbeMaxSampleSpreadMm > 0: strict consecutive-pair tolerance, 3 kept touches, R ignored.
; Per-invocation override: R = inner sample count when tolerance disabled (limit = 0).
; Without F, when the first touch runs faster than the rest, it only locates the surface: it is not
; pair-checked, averaged or put in the H hit sums, and retries repeat the fine touches only.
; With F every touch counts, as before.
;
; USAGE: G6512 [X|Y|Z|A]<pos> I<probeID> [F] [R] [L] [O] [H] [B]
;   L = tolerance limit override in mm (default global.nxtProbeMaxSampleSpreadMm)
;   O = extra 3-touch retry cycles when tolerance is enabled
;   B = back-off feed in mm/min (default: rapid). The 1-2-3 block test uses it so the block isn't shaken

if { !inputs[state.thisInput].active }
    M99

; --- Parameter Validation ---

var axisParams = { null, null, null, null }
if { exists(param.X) }
    set var.axisParams[0] = param.X
if { exists(param.Y) }
    set var.axisParams[1] = param.Y
if { exists(param.Z) }
    set var.axisParams[2] = param.Z
if { exists(param.A) }
    set var.axisParams[3] = param.A
var probeAxisIndex = -1

while { iterations < #var.axisParams }
    if { var.axisParams[iterations] != null }
        if { var.probeAxisIndex != -1 }
            abort { "G6512: Exactly one of X, Y, Z, or A must be specified"}
        set var.probeAxisIndex = { iterations }

if { var.probeAxisIndex == -1 }
    abort { "G6512: Exactly one of X, Y, Z, or A must be specified" }

if { !exists(param.I) || param.I == null || param.I < 0 || sensors.probes[param.I].type < 5 || sensors.probes[param.I].type > 8 }
    abort { "G6512: Invalid probe ID I" }

if { exists(param.L) && param.L < 0 }
    abort { "G6512: Tolerance limit L must be >= 0" }
if { exists(param.O) && param.O < 0 }
    abort { "G6512: Outer retries O must be >= 0" }
; Callers may pass B{null}: treat that as no B, like F.
var hasB = { exists(param.B) && param.B != null }
if { var.hasB && param.B <= 0 }
    abort { "G6512: Back-off feed B must be above 0" }

var toleranceLimitMm = { exists(param.L) ? param.L : global.nxtProbeMaxSampleSpreadMm }
var outerRetries = { exists(param.O) ? floor(param.O) : global.nxtProbeSampleOuterRetries }
var toleranceEnabled = { var.toleranceLimitMm > 0 }
var retries = { exists(param.R) ? param.R : global.nxtProbeInnerSampleCount }
if { var.toleranceEnabled }
    set var.retries = 3
elif { var.retries < 1 }
    set var.retries = 1

var outerLimit = { var.toleranceEnabled ? var.outerRetries + 1 : 1 }

G90 G21 G94

M5000

var targetVector = { global.nxtAbsPos }
var hasA = { #var.targetVector > 3 }

set var.targetVector[0] = { exists(param.X) ? param.X : var.targetVector[0] }
set var.targetVector[1] = { exists(param.Y) ? param.Y : var.targetVector[1] }
set var.targetVector[2] = { exists(param.Z) ? param.Z : var.targetVector[2] }
if { var.hasA }
    set var.targetVector[3] = { exists(param.A) ? param.A : var.targetVector[3] }

; Limit-check only the probed axis (held axes stay at current pose for G38)
if { var.probeAxisIndex == 0 }
    M6515 X{var.targetVector[0]}
elif { var.probeAxisIndex == 1 }
    M6515 Y{var.targetVector[1]}
elif { var.probeAxisIndex == 2 }
    M6515 Z{var.targetVector[2]}
elif { var.probeAxisIndex == 3 }
    M6515 A{var.targetVector[3]}

; Callers pass F{var.feedRate}, which is F{null} when no feed was given: treat that as no F.
var hasF = { exists(param.F) && param.F != null }
var roughSpeed = { var.hasF ? param.F : sensors.probes[param.I].speeds[0] }
var fineSpeed = { var.hasF ? param.F : sensors.probes[param.I].speeds[1] }

if { var.roughSpeed == var.fineSpeed && !var.hasF }
    set var.fineSpeed = { var.roughSpeed / 5 }

; Touch probe: clamp to ≤200 / ≤50 mm/min (reliable trigger; matches G6511)
var isTouchProbe = false
if { exists(global.nxtTouchProbeID) && global.nxtTouchProbeID != null }
    if { param.I == global.nxtTouchProbeID }
        set var.isTouchProbe = true
if { var.isTouchProbe }
    if { var.roughSpeed > 200 || var.roughSpeed <= 0 }
        set var.roughSpeed = 200
    if { var.fineSpeed > 50 || var.fineSpeed <= 0 }
        set var.fineSpeed = 50

; A fast touch exists only when the first touch really runs faster, so this is worked out after the caps.
; A slower first touch (fine feed set above rough) is counted like the rest and adds no touch.
var fastFirst = false
; With F every touch counts, as before. The caps can still run the first touch faster with F
; (G6511's R1 L0 quick find runs at 200, fine is capped to 50); that call stays one touch.
; F{null} (no feed from a canned cycle) counts as no F, and roughSpeed/fineSpeed are probe feeds then.
if { !var.hasF }
    set var.fastFirst = { var.roughSpeed > var.fineSpeed }

; Resolve touch-probe deflection (µm). nxtProbeDeflection is {X,Y,Z}; Z unused for now.
; Legacy: scalar, {x}, or {x,y}. Toolsetter must NOT apply stylus defl.
; A-axis / Z: no linear tip/deflection compensation (Z = raw trigger).
var probeDeflectionUm = 0
var applyTouchDefl = false
if { exists(param.I) && exists(global.nxtTouchProbeID) && global.nxtTouchProbeID != null }
    if { param.I == global.nxtTouchProbeID }
        set var.applyTouchDefl = true
; XY only — Z deflection discarded for now
var applyAxisDefl = { var.applyTouchDefl && (var.probeAxisIndex == 0 || var.probeAxisIndex == 1) }
if { var.applyAxisDefl && exists(global.nxtProbeDeflection) && global.nxtProbeDeflection != null }
    var deflLen = { #global.nxtProbeDeflection }
    if { var.deflLen >= 3 }
        if { global.nxtProbeDeflection[var.probeAxisIndex] != null }
            set var.probeDeflectionUm = { global.nxtProbeDeflection[var.probeAxisIndex] * 1000 }
    elif { var.deflLen >= 2 }
        if { var.probeAxisIndex == 1 }
            if { global.nxtProbeDeflection[1] != null }
                set var.probeDeflectionUm = { global.nxtProbeDeflection[1] * 1000 }
        elif { global.nxtProbeDeflection[0] != null }
            set var.probeDeflectionUm = { global.nxtProbeDeflection[0] * 1000 }
    elif { var.deflLen >= 1 }
        if { global.nxtProbeDeflection[0] != null }
            set var.probeDeflectionUm = { global.nxtProbeDeflection[0] * 1000 }
    else
        ; Scalar legacy
        set var.probeDeflectionUm = { global.nxtProbeDeflection * 1000 }

var probeTipRadiusUm = 0
if { var.applyAxisDefl }
    if { exists(global.nxtProbeTipRadius) && global.nxtProbeTipRadius != null }
        set var.probeTipRadiusUm = { global.nxtProbeTipRadius * 1000 }

if { exists(param.H) && param.H != null && (param.H < 0 || param.H > 3) }
    abort { "G6512: Hit slot H must be 0..3 when provided" }

; --- Outer: repeat the set of counted touches if consecutive-pair tolerance fails ---
; The fast touch (fastFirst) runs once, as the first touch of the first set. Retry sets have no fast touch.

var attempt = 0
var toleranceOk = false
var lastPairDeltaMm = 0.0
var lastPairOverMm = 0.0
var lastFailedPairLabel = ""
var finalSumUm = 0.0
var finalCount = 0
var finalHitX = 0.0
var finalHitY = 0.0
var finalHitN = 0
var finalV1Mm = 0.0
var finalV2Mm = 0.0
var finalV3Mm = 0.0
; True only while a fast touch is still to run: during the first set when fastFirst is true.
; False from the start when there is no faster first touch (F given, or equal or slower rough feed).
var fastLeft = { var.fastFirst }

while { var.attempt < var.outerLimit && var.toleranceOk == false }
    set var.attempt = { var.attempt + 1 }

    var sum = 0.0
    var count = 0
    ; Feed for the first touch of the set: rough for the fast touch, and as before whenever there is
    ; no faster first touch (F given, equal feeds, rough below fine); fine only in a retry set after a fast touch
    var speed = { (var.fastLeft || !var.fastFirst) ? var.roughSpeed : var.fineSpeed }
    ; With F, the first touch of every set runs at roughSpeed, as before
    if { var.hasF }
        set var.speed = { var.roughSpeed }
    var pairsOk = true
    var v1Um = 0.0
    var v2Um = 0.0
    var v3Um = 0.0
    var hitSumX = 0.0
    var hitSumY = 0.0
    var hitN = 0

    ; touchIdx counts every touch of the set; sampleIdx counts the touches that are kept
    var touchIdx = 0
    while { var.touchIdx < var.retries + (var.fastLeft ? 1 : 0) }
        var isFast = { var.fastLeft && var.touchIdx == 0 }
        var sampleIdx = { var.fastLeft ? var.touchIdx - 1 : var.touchIdx }

        M5000

        var startPos = { global.nxtAbsPos }

        if { var.hasA }
            G53 G38.2 K{param.I} F{var.speed} X{var.targetVector[0]} Y{var.targetVector[1]} Z{var.targetVector[2]} A{var.targetVector[3]}
        else
            G53 G38.2 K{param.I} F{var.speed} X{var.targetVector[0]} Y{var.targetVector[1]} Z{var.targetVector[2]}

        if { result != 0 }
            abort { "G6512: Probe failed to trigger" }

        M400
        M5000

        var triggeredPos = global.nxtAbsPos[var.probeAxisIndex]
        var direction = { var.targetVector[var.probeAxisIndex] > var.startPos[var.probeAxisIndex] ? 1 : -1 }
        ; X/Y: surface = T + dir*(R − D). Z: raw trigger (no D, no tip R). A: raw.
        var compensated = { var.triggeredPos * 1000 }
        if { var.probeAxisIndex == 0 || var.probeAxisIndex == 1 }
            var tipMinusDefl = { var.probeTipRadiusUm - var.probeDeflectionUm }
            set var.compensated = { var.compensated + (var.tipMinusDefl * var.direction) }

        if { var.isFast }
            echo "G6512: locate axis " ^ move.axes[var.probeAxisIndex].letter ^ " = " ^ { var.compensated / 1000 } ^ " mm (not averaged)"
        elif { var.toleranceEnabled }
            echo "G6512: attempt " ^ { var.sampleIdx + 1 } ^ "/3 axis " ^ move.axes[var.probeAxisIndex].letter ^ " = " ^ { var.compensated / 1000 } ^ " mm"
        else
            echo "G6512: attempt " ^ { var.sampleIdx + 1 } ^ "/" ^ var.retries ^ " axis " ^ move.axes[var.probeAxisIndex].letter ^ " = " ^ { var.compensated / 1000 } ^ " mm"

        ; Only kept touches are pair-checked, averaged and put in the H hit sums
        if { !var.isFast }
            if { var.toleranceEnabled && var.sampleIdx == 0 }
                set var.v1Um = var.compensated
            elif { var.toleranceEnabled && var.sampleIdx == 1 }
                set var.v2Um = var.compensated
                var pairDeltaMm = { abs(var.compensated - var.v1Um) / 1000 }
                if { var.pairDeltaMm > var.toleranceLimitMm }
                    set var.pairsOk = false
                    set var.lastPairDeltaMm = var.pairDeltaMm
                    set var.lastPairOverMm = { var.pairDeltaMm - var.toleranceLimitMm }
                    set var.lastFailedPairLabel = "1-2"
                    echo "G6512: pair 1-2 delta " ^ var.pairDeltaMm ^ " mm exceeds limit " ^ var.toleranceLimitMm ^ " mm (over by " ^ var.lastPairOverMm ^ " mm)"
            elif { var.toleranceEnabled && var.sampleIdx == 2 }
                set var.v3Um = var.compensated
                var pairDeltaMm = { abs(var.compensated - var.v2Um) / 1000 }
                if { var.pairDeltaMm > var.toleranceLimitMm }
                    set var.pairsOk = false
                    set var.lastPairDeltaMm = var.pairDeltaMm
                    set var.lastPairOverMm = { var.pairDeltaMm - var.toleranceLimitMm }
                    set var.lastFailedPairLabel = "2-3"
                    echo "G6512: pair 2-3 delta " ^ var.pairDeltaMm ^ " mm exceeds limit " ^ var.toleranceLimitMm ^ " mm (over by " ^ var.lastPairOverMm ^ " mm)"

            set var.sum = { var.sum + var.compensated }
            set var.count = { var.count + 1 }

            if { exists(param.H) && param.H != null }
                var hitX = { var.probeAxisIndex == 0 ? var.compensated / 1000 : global.nxtAbsPos[0] }
                var hitY = { var.probeAxisIndex == 1 ? var.compensated / 1000 : global.nxtAbsPos[1] }
                set var.hitSumX = { var.hitSumX + var.hitX }
                set var.hitSumY = { var.hitSumY + var.hitY }
                set var.hitN = { var.hitN + 1 }

        set var.speed = { var.fineSpeed }

        ; A is rotary — skip diveHeight backoff (those distances are millimetres)
        var nxtSkipBackoff = { var.probeAxisIndex == 3 }
        if { !var.nxtSkipBackoff }
            var backoffDistance = { var.touchIdx == 0 ? sensors.probes[param.I].diveHeights[0] : sensors.probes[param.I].diveHeights[1] }
            var backoffRequested = { var.triggeredPos - (var.direction * var.backoffDistance) }
            var backoffTarget = { var.backoffRequested }
            var axisMin = { move.axes[var.probeAxisIndex].min }
            var axisMax = { move.axes[var.probeAxisIndex].max }
            if { var.backoffTarget < var.axisMin }
                set var.backoffTarget = { var.axisMin }
            elif { var.backoffTarget > var.axisMax }
                set var.backoffTarget = { var.axisMax }
            if { var.backoffTarget != var.backoffRequested }
                var boAxis = { move.axes[var.probeAxisIndex].letter }
                echo "G6512: backoff " ^ var.boAxis ^ " clamped " ^ var.backoffRequested ^ " -> " ^ var.backoffTarget

            var backoffVector = { global.nxtAbsPos }
            if { var.hasA }
                while { #var.backoffVector < 4 }
                    set var.backoffVector[#var.backoffVector] = 0
            set var.backoffVector[var.probeAxisIndex] = var.backoffTarget

            ; Backoff, rapid unless B gives a feed — full pose so leftover G38 cannot resume a wall
            if { var.hasB }
                if { var.hasA }
                    G53 G1 X{var.backoffVector[0]} Y{var.backoffVector[1]} Z{var.backoffVector[2]} A{var.backoffVector[3]} F{param.B}
                else
                    G53 G1 X{var.backoffVector[0]} Y{var.backoffVector[1]} Z{var.backoffVector[2]} F{param.B}
            else
                if { var.hasA }
                    G53 G0 X{var.backoffVector[0]} Y{var.backoffVector[1]} Z{var.backoffVector[2]} A{var.backoffVector[3]}
                else
                    G53 G0 X{var.backoffVector[0]} Y{var.backoffVector[1]} Z{var.backoffVector[2]}
        M400

        if { sensors.probes[param.I].recoveryTime > 0 }
            G4 P{ ceil(sensors.probes[param.I].recoveryTime * 1000) }

        set var.touchIdx = { var.touchIdx + 1 }

    ; The fast touch has run: retry sets are fine touches only
    set var.fastLeft = false

    if { var.toleranceEnabled && var.count < 3 }
        set var.pairsOk = false
        set var.lastFailedPairLabel = "sample-count"
        echo "G6512: Expected 3 tolerance touches, got " ^ var.count

    if { !var.toleranceEnabled || var.pairsOk }
        set var.toleranceOk = true
        set var.finalSumUm = var.sum
        set var.finalCount = var.count
        set var.finalHitX = var.hitSumX
        set var.finalHitY = var.hitSumY
        set var.finalHitN = var.hitN
        if { var.toleranceEnabled }
            set var.finalV1Mm = { var.v1Um / 1000 }
            set var.finalV2Mm = { var.v2Um / 1000 }
            set var.finalV3Mm = { var.v3Um / 1000 }
    elif { var.toleranceEnabled }
        echo "G6512: Consecutive-pair tolerance failed — probe cycle retry " ^ var.attempt ^ " of " ^ var.outerLimit

if { var.toleranceOk == false }
    var nxtG6512Abort = { "G6512: Repeatability failed: pair " ^ var.lastFailedPairLabel }
    set var.nxtG6512Abort = { var.nxtG6512Abort ^ " delta " ^ var.lastPairDeltaMm ^ " mm > " ^ var.toleranceLimitMm }
    set var.nxtG6512Abort = { var.nxtG6512Abort ^ " mm (over by " ^ var.lastPairOverMm ^ " mm) after " ^ var.outerLimit ^ " cycle(s)" }
    abort { var.nxtG6512Abort }

var nxtResultMm = { round(var.finalSumUm / var.finalCount) / 1000 }
if { var.probeAxisIndex == 2 }
    if { !exists(global.nxtWcsHitZ) }
        global nxtWcsHitZ = null
    if { !exists(global.nxtWcsNormZ) }
        global nxtWcsNormZ = null
    set global.nxtWcsHitZ = { var.nxtResultMm }
    M98 P"nxt-wcs-z-from-hit.g"
    set global.nxtLastProbeResult = { global.nxtWcsNormZ }
else
    set global.nxtLastProbeResult = { var.nxtResultMm }

if { exists(param.H) && param.H != null }
    if { var.finalHitN <= 0 }
        abort { "G6512: H" ^ param.H ^ " requested but no XY hits were recorded" }
    ; nxt-vars declares nxtProbeHitXY null — never use # on null.
    if { !exists(global.nxtProbeHitXY) }
        global nxtProbeHitXY = { vector(8, 0.0) }
    elif { global.nxtProbeHitXY == null }
        set global.nxtProbeHitXY = { vector(8, 0.0) }
    elif { #global.nxtProbeHitXY < 8 }
        set global.nxtProbeHitXY = { vector(8, 0.0) }
    set global.nxtProbeHitXY[2 * param.H] = { var.finalHitX / var.finalHitN }
    set global.nxtProbeHitXY[2 * param.H + 1] = { var.finalHitY / var.finalHitN }

echo "G6512: Compensated probe result for axis " ^ move.axes[var.probeAxisIndex].letter ^ ": " ^ global.nxtLastProbeResult
if { var.toleranceEnabled }
    var nxtG6512Ok = { "G6512: Tolerance ok — average " ^ global.nxtLastProbeResult ^ " mm" }
    set var.nxtG6512Ok = { var.nxtG6512Ok ^ " (v1=" ^ var.finalV1Mm ^ " v2=" ^ var.finalV2Mm ^ " v3=" ^ var.finalV3Mm ^ ")" }
    set var.nxtG6512Ok = { var.nxtG6512Ok ^ ", limit " ^ var.toleranceLimitMm ^ " mm per pair" }
    echo { var.nxtG6512Ok }
