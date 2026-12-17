; M5014.g: BACKLASH WITH A DIAL OR DIGITAL INDICATOR (#23)
;
; Reads the indicator at the same commanded position after arriving from each side
; (Buildbotics' method):
;   A: away by L and back (the last move is toward the face), then read
;   B: toward by L and back (the last move is away from the face), then read
; backlash = |mean(B - A)|. Steps/mm and where the indicator was zeroed cancel out.
; The axis's M425 is 0 during the test and restored on every exit. V1 (the
; Check) keeps the current M425: the pairs should then be near 0.
;
; The indicator stays in contact the whole time: its tip is pressed in to about
; the middle of its travel, and the legs (2 mm) stay well inside that.
;
; Z: the indicator is held clear of the bed with its tip up under the collet nut,
; or clamped to the spindle with its tip down on the bed. Either way Z up is
; away from the tip, so D is +1 (the default) and -1 is refused.
;
; Result: global.nxtCalBacklashMeas = {axis index, backlash, mean(B - A),
; min(B - A), max(B - A), 1 if V1 else 0, the axis's M425 before the test}.
;
; USAGE: M5014 X0|Y0|Z0 D<+1|-1> [L<mm>] [R<pairs>] [F<mm/min>] [V1]
;   D = direction away from the face (Z: +1 only, the default)
;   L = leg length, default 2 mm (more than 0, at most 5)
;   R = reading pairs, default 3 (1 to 5)
;   F = feed for the legs, default 300 mm/min
;   V = 1 to check: keep the current M425

if { !inputs[state.thisInput].active }
    M99

if { exists(param.A) }
    abort { "M5014: backlash with an indicator is for X, Y or Z only" }

var axisIdx = -1
var nAxes = 0
if { exists(param.X) }
    set var.axisIdx = 0
    set var.nAxes = { var.nAxes + 1 }
if { exists(param.Y) }
    set var.axisIdx = 1
    set var.nAxes = { var.nAxes + 1 }
if { exists(param.Z) }
    set var.axisIdx = 2
    set var.nAxes = { var.nAxes + 1 }
if { var.nAxes != 1 }
    abort { "M5014: give exactly one of X, Y or Z" }
if { #move.axes < 3 || !move.axes[var.axisIdx].visible }
    abort { "M5014: that axis isn''t available" }
var letter = { move.axes[var.axisIdx].letter }

var dirAway = 0
if { var.axisIdx == 2 }
    if { exists(param.D) && param.D < 0 }
        abort { "M5014: Z is always D+1 (up is away from the indicator''s tip)" }
    set var.dirAway = 1
else
    if { !exists(param.D) || param.D == 0 }
        abort { "M5014: D must be +1 or -1 (the direction away from the face)" }
    set var.dirAway = { param.D > 0 ? 1 : -1 }

var legMm = { exists(param.L) ? param.L : 2 }
if { var.legMm <= 0 || var.legMm > 5 }
    abort { "M5014: L must be more than 0 and at most 5 mm" }
var pairs = { exists(param.R) ? floor(param.R) : 3 }
if { var.pairs < 1 || var.pairs > 5 }
    abort { "M5014: R must be 1 to 5" }
var feed = { exists(param.F) ? param.F : 300 }
if { var.feed <= 0 }
    abort { "M5014: F must be more than 0" }
var verify = { exists(param.V) && param.V == 1 }
var vFlag = { var.verify ? 1 : 0 }

G90
G21
G94

var title = { "nxt: Backlash " ^ var.letter }
var setupMsg = { "Put the indicator''s tip on the " ^ var.letter ^ " face, pressed in to about the middle of its travel." }
if { var.axisIdx == 2 }
    set var.setupMsg = "Indicator square to Z: tip up under the collet nut, or on the spindle with its tip on the bed. Press it in to mid travel."
M291 P{var.setupMsg} R{var.title} X1 Y1 Z1 J2 T0 S3
if { result != 0 }
    abort { "M5014: cancelled, nothing changed" }
M400

; RRF clamps a relative move at the M208 limits (M564 R1) without an error,
; which would shorten a leg. The limits apply to machinePosition.
var here = { move.axes[var.axisIdx].machinePosition }
var pastMin = { var.here - var.legMm < move.axes[var.axisIdx].min }
var pastMax = { var.here + var.legMm > move.axes[var.axisIdx].max }
if { move.limitAxes && move.axes[var.axisIdx].homed && (var.pastMin || var.pastMax) }
    abort { "M5014: a " ^ var.legMm ^ " mm move would pass the " ^ var.letter ^ " limit. Start further from it." }

; Every exit from here on restores these (one line, all three axes).
var saved = { move.axes[0].backlash, move.axes[1].backlash, move.axes[2].backlash }
var inEffect = { var.saved[var.axisIdx] }
if { !var.verify }
    if { var.axisIdx == 0 }
        M425 X0
    elif { var.axisIdx == 1 }
        M425 Y0
    else
        M425 Z0

M291 P"Zero the indicator now." R{var.title} J2 T0 S3
if { result != 0 }
    M425 X{var.saved[0]} Y{var.saved[1]} Z{var.saved[2]}
    abort { "M5014: cancelled, M425 restored" }

; One relative leg away from the face; zero on the other axes, so only this one moves.
var a = { var.dirAway * var.legMm }
var aX = { var.axisIdx == 0 ? var.a : 0 }
var aY = { var.axisIdx == 1 ? var.a : 0 }
var aZ = { var.axisIdx == 2 ? var.a : 0 }
var nRead = { 2 * var.pairs }
var n = 0
var sum = 0.0
var dMin = 0.0
var dMax = 0.0
while { var.n < var.pairs }
    ; A: away and back, so the last move is toward the face
    G91
    G1 X{var.aX} Y{var.aY} Z{var.aZ} F{var.feed}
    G1 X{0 - var.aX} Y{0 - var.aY} Z{0 - var.aZ} F{var.feed}
    G90
    M400
    var msgA = { "Reading " ^ (2 * var.n + 1) ^ " of " ^ var.nRead ^ ", in mm, with its sign. On a dial, use minus for the other side of 0, the same way every time." }
    M291 P{var.msgA} R{var.title} J2 T0 S6 F0
    if { result != 0 }
        M425 X{var.saved[0]} Y{var.saved[1]} Z{var.saved[2]}
        abort { "M5014: cancelled, M425 restored" }
    var readA = { input }
    ; B: toward and back, so the last move is away from the face
    G91
    G1 X{0 - var.aX} Y{0 - var.aY} Z{0 - var.aZ} F{var.feed}
    G1 X{var.aX} Y{var.aY} Z{var.aZ} F{var.feed}
    G90
    M400
    var msgB = { "Reading " ^ (2 * var.n + 2) ^ " of " ^ var.nRead ^ ", in mm, with its sign. On a dial, use minus for the other side of 0, the same way every time." }
    M291 P{var.msgB} R{var.title} J2 T0 S6 F0
    if { result != 0 }
        M425 X{var.saved[0]} Y{var.saved[1]} Z{var.saved[2]}
        abort { "M5014: cancelled, M425 restored" }
    var readB = { input }
    var d = { var.readB - var.readA }
    set var.sum = { var.sum + var.d }
    set var.dMin = { var.n == 0 ? var.d : min(var.dMin, var.d) }
    set var.dMax = { var.n == 0 ? var.d : max(var.dMax, var.d) }
    echo { "M5014: " ^ var.letter ^ " pair " ^ (var.n + 1) ^ ": A " ^ var.readA ^ ", B " ^ var.readB ^ ", B-A " ^ var.d }
    set var.n = { var.n + 1 }
M425 X{var.saved[0]} Y{var.saved[1]} Z{var.saved[2]}

var m = { var.sum / var.pairs }
if { !exists(global.nxtCalBacklashMeas) }
    global nxtCalBacklashMeas = { var.axisIdx, abs(var.m), var.m, var.dMin, var.dMax, var.vFlag, var.inEffect }
else
    set global.nxtCalBacklashMeas = { var.axisIdx, abs(var.m), var.m, var.dMin, var.dMax, var.vFlag, var.inEffect }

var kind = { var.verify ? "check, residual" : "backlash" }
echo { "M5014: " ^ var.letter ^ " " ^ var.kind ^ " " ^ abs(var.m) ^ " mm (B-A " ^ var.dMin ^ " to " ^ var.dMax ^ "), M425 " ^ var.inEffect }
