; nxt-corner-intersect.g: CORNER XY + SKEW FROM TWO FACE ENDPOINT PAIRS
;
; Expects nxtProbeHitXY packed by caller:
;   [0],[1] X-face p0; [2],[3] X-face p1  (probe-X face; 1-pt → p0==p1 → vertical)
;   [4],[5] Y-face p0; [6],[7] Y-face p1  (probe-Y face; 1-pt → p0==p1 → horizontal)
; Optional H/I = face lengths for θ weighting (longer face wins); T = skew limit.
;
; Writes: global.nxtFaceCornerX, nxtFaceCornerY, nxtFaceThetaDeg

if { !inputs[state.thisInput].active }
    M99

if { !exists(global.nxtProbeHitXY) || global.nxtProbeHitXY == null }
    abort { "nxt-corner-intersect: nxtProbeHitXY missing" }

if { #global.nxtProbeHitXY < 8 }
    abort { "nxt-corner-intersect: nxtProbeHitXY too short" }

var x1 = { global.nxtProbeHitXY[0] }
var y1 = { global.nxtProbeHitXY[1] }
var x2 = { global.nxtProbeHitXY[2] }
var y2 = { global.nxtProbeHitXY[3] }
var x3 = { global.nxtProbeHitXY[4] }
var y3 = { global.nxtProbeHitXY[5] }
var x4 = { global.nxtProbeHitXY[6] }
var y4 = { global.nxtProbeHitXY[7] }

var skewLimit = { exists(param.T) ? param.T : global.nxtProbeMaxSkewDeg }
var fX = { exists(param.H) ? param.H : 0 }
var fY = { exists(param.I) ? param.I : 0 }

var xFace1pt = { abs(var.x2 - var.x1) < 0.0005 && abs(var.y2 - var.y1) < 0.0005 }
var yFace1pt = { abs(var.x4 - var.x3) < 0.0005 && abs(var.y4 - var.y3) < 0.0005 }

if { !exists(global.nxtFaceCornerX) }
    global nxtFaceCornerX = null
if { !exists(global.nxtFaceCornerY) }
    global nxtFaceCornerY = null
if { !exists(global.nxtFaceThetaDeg) }
    global nxtFaceThetaDeg = 0

; Both single-point → axis-aligned corner (legacy quick)
if { var.xFace1pt && var.yFace1pt }
    set global.nxtFaceCornerX = { var.x1 }
    set global.nxtFaceCornerY = { var.y3 }
    set global.nxtFaceThetaDeg = 0
    echo "nxt-corner-intersect: 1+1 pt corner X=" ^ var.x1 ^ " Y=" ^ var.y3
    M99

; Each face is a line from its first touch: X face x = x1 + kX * (y - y1), Y face y = y3 + kY * (x - x3).
; On a nearly square part both slopes are close to 0. Never use the X face's dy/dx: it's huge there,
; and y = m * x + c then loses up to tenths of a mm in RRF's 32-bit floats (#199).
; A 1-pt face is taken as square to its axis: slope 0.
var kX = 0
var kY = 0

if { !var.xFace1pt }
    if { abs(var.y2 - var.y1) < 0.0005 }
        abort { "nxt-corner-intersect: X-face touches have the same Y — cannot intersect" }
    set var.kX = { (var.x2 - var.x1) / (var.y2 - var.y1) }

if { !var.yFace1pt }
    if { abs(var.x4 - var.x3) < 0.0005 }
        abort { "nxt-corner-intersect: Y-face touches have the same X — cannot intersect" }
    set var.kY = { (var.y4 - var.y3) / (var.x4 - var.x3) }

; Distance along Y from the first X-face touch to the corner
var cornerDY = { ((var.y3 - var.y1) + var.kY * (var.x1 - var.x3)) / (1 - var.kX * var.kY) }
var xIntersect = { var.x1 + var.kX * var.cornerDY }
var yIntersect = { var.y1 + var.cornerDY }

if { isnan(var.xIntersect) || isnan(var.yIntersect) }
    abort { "nxt-corner-intersect: Could not calculate intersection" }

set global.nxtFaceCornerX = { var.xIntersect }
set global.nxtFaceCornerY = { var.yIntersect }

; Skew from longer face (legacy G6508.1 weighting); 0 if both 1-pt already handled
var thetaDeg = 0
if { !var.xFace1pt || !var.yFace1pt }
    var angX = 0
    var angY = 0
    if { !var.xFace1pt }
        set var.angX = { atan2(var.y2 - var.y1, var.x2 - var.x1) }
    if { !var.yFace1pt }
        set var.angY = { atan2(var.y4 - var.y3, var.x4 - var.x3) }
    var aR = { var.angY }
    if { var.fX > var.fY && !var.xFace1pt }
        set var.aR = { var.angX - (pi / 2) }
    elif { var.xFace1pt && !var.yFace1pt }
        set var.aR = { var.angY }
    elif { !var.xFace1pt && var.yFace1pt }
        set var.aR = { var.angX - (pi / 2) }
    while { var.aR > pi/4 || var.aR < -pi/4 }
        if { var.aR > pi/4 }
            set var.aR = { var.aR - pi/2 }
        elif { var.aR < -pi/4 }
            set var.aR = { var.aR + pi/2 }
    set var.thetaDeg = { degrees(var.aR) }

if { abs(var.thetaDeg) > var.skewLimit }
    abort { "nxt-corner-intersect: |skew| exceeds limit — square part or increase T" }

set global.nxtFaceThetaDeg = { var.thetaDeg }
echo { "nxt-corner-intersect: Corner X=" ^ var.xIntersect ^ " Y=" ^ var.yIntersect }
echo { "nxt-corner-intersect: Skew " ^ var.thetaDeg ^ " deg" }
