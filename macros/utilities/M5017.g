; M5017.g: THE 1-2-3 BLOCK ON ITS SIDE, FOR STEPS/MM AND DEFLECTION (#22)
;
; The block stands on a 1 x 3 in face, so it's 2 in tall.
;   Position 1: the 3 in side along X, the 1 in side along Y.
;   Position 2: turned a quarter turn, 1 in along X and 3 in along Y.
; Jog over the middle of the block (within about 4 mm), up to 20 mm above it.
; Each axis then sees the 3 in and the 1 in size, a 50.8 mm baseline, and the
; Calibration panel works out steps/mm and the probe deflection from the four.
;
; It touches the top, goes to 5 mm above it, and runs G6503 S1 (sizes only: no
; result slot, no WCS) with 3 points a face, 8 mm clearance and 5 mm reach.
; The side touches are 5 mm below the top: that clears a holed block's holes
; (centres usually 12.7 mm in from the edges) in either position.
;
; Z1 (position 1 only): Z steps/mm too. 3 touches on the bed B mm in front of
; the -Y face (default 30, so the probe body clears the block), then 3 on the
; top. Both touch downward, so probe offsets and backlash cancel. The bed must
; be flat and hard, and the block must sit on it.
;
; Block sizes: global.nxtCalBlockMm = {1 in, 2 in, 3 in} when set (measured),
; else 25.4 / 50.8 / 76.2. Z uses the 2 in size.
;
; Result: global.nxtCalBlockMeas = {P, size along X, size along Y, steps/mm X,
; Y, Z, M425 X, Y, deflection X, Y, top Z, bed Z} (top / bed Z null without Z1;
; machine coordinates). Steps/mm, M425 and deflection are the ones in effect.
;
; USAGE: M5017 P1|P2 [Z1] [B<mm>]

if { !inputs[state.thisInput].active }
    M99

if { !global.nxtFeatureTouchProbe }
    abort { "M5017: needs the touch probe (turn it on in Configuration)" }
if { global.nxtTouchProbeID == null }
    abort { "M5017: touch probe ID not configured" }
if { state.currentTool != global.nxtProbeToolID }
    abort { "M5017: select the touch probe (T" ^ global.nxtProbeToolID ^ ") first" }

if { !exists(param.P) || (param.P != 1 && param.P != 2) }
    abort { "M5017: P must be 1 or 2 (the block's position)" }
var pos = { param.P }
var withZ = { exists(param.Z) && param.Z == 1 }
if { var.withZ && var.pos != 1 }
    abort { "M5017: Z1 needs the block in position 1" }
var bedOff = { exists(param.B) ? param.B : 30 }
if { var.bedOff < 20 || var.bedOff > 60 }
    abort { "M5017: B must be 20 to 60 mm" }

var inch1 = 25.4
var inch2 = 50.8
var inch3 = 76.2
if { exists(global.nxtCalBlockMm) && global.nxtCalBlockMm != null }
    set var.inch1 = { global.nxtCalBlockMm[0] }
    set var.inch2 = { global.nxtCalBlockMm[1] }
    set var.inch3 = { global.nxtCalBlockMm[2] }
var sizeX = { var.pos == 1 ? var.inch3 : var.inch1 }
var sizeY = { var.pos == 1 ? var.inch1 : var.inch3 }

; The settings in effect, so the panel works from what the sizes were measured with.
var sX = { move.axes[0].stepsPerMm }
var sY = { move.axes[1].stepsPerMm }
var sZ = { move.axes[2].stepsPerMm }
var bX = { move.axes[0].backlash }
var bY = { move.axes[1].backlash }
var defX = 0
var defY = 0
if { exists(global.nxtProbeDeflection) && global.nxtProbeDeflection != null }
    if { #global.nxtProbeDeflection >= 2 }
        set var.defX = { global.nxtProbeDeflection[0] == null ? 0 : global.nxtProbeDeflection[0] }
        set var.defY = { global.nxtProbeDeflection[1] == null ? 0 : global.nxtProbeDeflection[1] }
    elif { #global.nxtProbeDeflection == 1 && global.nxtProbeDeflection[0] != null }
        set var.defX = { global.nxtProbeDeflection[0] }
        set var.defY = { global.nxtProbeDeflection[0] }

var probeId = { global.nxtTouchProbeID }
G90
G21
G94

M5000
var startX = { global.nxtAbsPos[0] }
var startY = { global.nxtAbsPos[1] }
var startZ = { global.nxtAbsPos[2] }

; The top: straight down from the start, at most 20 mm.
G6512 Z{var.startZ - 20} I{var.probeId}
var topZ = { global.nxtWcsHitZ }
var safeZ = { var.topZ + 5 }

; The sides: G6503 goes L below where it starts, so 5 mm below the top.
G6550 Z{var.topZ + 5} I{var.probeId}
G6503 S1 W{var.sizeX} H{var.sizeY} L10 N3 C8 O5 E10 T5
var measX = { global.nxtProbeBlockSize[0] }
var measY = { global.nxtProbeBlockSize[1] }

var dX = { abs(var.measX - var.sizeX) }
if { var.dX > 0.5 }
    var msgX = { "M5017: position " ^ var.pos ^ ": X measured " ^ var.measX ^ " mm, expected about " ^ var.sizeX }
    abort { var.msgX ^ ". Is the block in position " ^ var.pos ^ "?" }
var dY = { abs(var.measY - var.sizeY) }
if { var.dY > 0.5 }
    var msgY = { "M5017: position " ^ var.pos ^ ": Y measured " ^ var.measY ^ " mm, expected about " ^ var.sizeY }
    abort { var.msgY ^ ". Is the block in position " ^ var.pos ^ "?" }

var topOut = null
var bedOut = null
if { var.withZ }
    var zMsg = { "Z: the probe goes down to the bed " ^ var.bedOff ^ " mm in front of the block. Its body must clear the block." }
    M291 P{var.zMsg} R"nxt: Z steps/mm" J2 T0 S3
    if { result != 0 }
        abort { "M5017: Z cancelled" }
    ; G6503 ends over the block's centre.
    M5000
    var cx = { global.nxtAbsPos[0] }
    var cy = { global.nxtAbsPos[1] }
    var bedY = { var.cy - var.sizeY / 2 - var.bedOff }
    var bedTarget = { var.topZ - var.inch2 - 10 }
    var sumBed = 0
    var sumTop = 0
    var zi = 0
    while { var.zi < 3 }
        var px = { var.cx + (var.zi - 1) * 20 }
        G6550 X{var.px} Y{var.bedY} I{var.probeId}
        G6512 Z{var.bedTarget} I{var.probeId}
        set var.sumBed = { var.sumBed + global.nxtWcsHitZ }
        G6550 Z{var.safeZ} I{var.probeId}
        set var.zi = { var.zi + 1 }
    set var.zi = 0
    while { var.zi < 3 }
        var px = { var.cx + (var.zi - 1) * 20 }
        G6550 X{var.px} Y{var.cy} I{var.probeId}
        G6512 Z{var.topZ - 5} I{var.probeId}
        set var.sumTop = { var.sumTop + global.nxtWcsHitZ }
        G6550 Z{var.safeZ} I{var.probeId}
        set var.zi = { var.zi + 1 }
    set var.topOut = { var.sumTop / 3 }
    set var.bedOut = { var.sumBed / 3 }

if { !exists(global.nxtCalBlockMeas) }
    global nxtCalBlockMeas = { var.pos, var.measX, var.measY, var.sX, var.sY, var.sZ, var.bX, var.bY, var.defX, var.defY, var.topOut, var.bedOut }
else
    set global.nxtCalBlockMeas = { var.pos, var.measX, var.measY, var.sX, var.sY, var.sZ, var.bX, var.bY, var.defX, var.defY, var.topOut, var.bedOut }

echo { "M5017: position " ^ var.pos ^ ": X " ^ var.measX ^ " mm (block " ^ var.sizeX ^ "), Y " ^ var.measY ^ " mm (block " ^ var.sizeY ^ ")" }
if { var.withZ }
    echo { "M5017: Z top - bed " ^ (var.topOut - var.bedOut) ^ " mm (block " ^ var.inch2 ^ ")" }

; Back to the start, over the block.
G6550 Z{max(var.safeZ, var.startZ)} I{var.probeId}
G6550 X{var.startX} Y{var.startY} I{var.probeId}
G6550 Z{var.startZ} I{var.probeId}
