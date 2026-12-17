; G6501.g: BOSS PROBE (CIRCULAR BOSS)
;
; Three triangulated OD touches at 0/120/240 deg via G6513 (same geometry
; family as G6501.1). C = approach clearance (outside air before OD).
; nxt-probe-circle-fit.g fits the circle through the raw touches (G6513 C0) and
; applies the tip radius along each radius, so the centre doesn't depend on
; where the probe starts (#75).
; Raises to startZ between touches. After fit: M400, raise to startZ
; with XY pinned, then G53 G1 to circumcenter XY. G10 uses the fit.
;
; USAGE: G6501 P|U D<diameter> L<depth> [F] [R] [C] [O] [Q]
; Circle fit → center only; rotation slot forced to 0 (no skew).

if { !inputs[state.thisInput].active }
    M99

; Ask stop.g to skip its end park, only inside a job: outside one stop.g doesn't
; park anyway, and a flag left set would skip the next job's park (#117).
if { exists(job.file.fileName) && job.file.fileName != null && job.file.fileName != "" }
    if { !exists(global.nxtSkipJobPark) }
        global nxtSkipJobPark = true
    else
        set global.nxtSkipJobPark = true

if { !global.nxtFeatureTouchProbe }
    abort { "G6501: Touch probe feature not enabled" }

if { global.nxtTouchProbeID == null }
    abort { "G6501: Touch probe ID not configured" }

if { state.currentTool != global.nxtProbeToolID }
    abort { "G6501: Touch probe (T" ^ global.nxtProbeToolID ^ ") must be selected" }

if { sensors.probes[global.nxtTouchProbeID].value[0] != 0 }
    abort { "G6501: Probe already triggered — clear stylus before starting" }

var pSlot = null
if { exists(param.U) && param.U != null }
    if { param.U < 1 || param.U > 9 }
        abort { "G6501: U must be 1-9" }
    set var.pSlot = { param.U - 1 }
elif { exists(param.P) && param.P != null }
    set var.pSlot = { param.P }
else
    abort { "G6501: P or U is required" }

if { var.pSlot < 0 || var.pSlot >= #global.nxtProbeResults }
    abort { "G6501: Result slot out of range" }

if { !exists(param.D) || param.D == null || param.D <= 0 }
    abort { "G6501: Diameter D required" }

if { !exists(param.L) || param.L == null || param.L <= 0 }
    abort { "G6501: Depth L required" }

var retries = { exists(param.R) ? param.R : global.nxtProbeInnerSampleCount }
var bossDiameter = { param.D }
var toolR = 0
if { state.currentTool <= limits.tools-1 && state.currentTool >= 0 }
    set var.toolR = { global.nxtTT[state.currentTool][0] }
; Approach clearance C: outside air before OD (default 5 mm, like G6503)
var clearance = 5.0
if { exists(param.C) && param.C != null && param.C > 0 }
    set var.clearance = { param.C }
set var.clearance = { var.clearance + var.toolR }
var overtravel = { (exists(param.O) ? param.O : 2.0) - var.toolR }
var probeDepth = { param.L }
var probeI = { global.nxtTouchProbeID }

echo "G6501: Starting boss probe (3-point triangulation at 120 deg)"
echo "G6501: Approach clearance C=" ^ var.clearance ^ " mm overtravel O=" ^ var.overtravel

M5000
var sX = { global.nxtAbsPos[0] }
var sY = { global.nxtAbsPos[1] }
var startZ = { global.nxtAbsPos[2] }
var probeZ = { var.startZ - var.probeDepth }
var bR = { var.bossDiameter / 2 }

echo "G6501: startZ=" ^ var.startZ ^ " L=" ^ var.probeDepth ^ " diveZ=" ^ var.probeZ
echo "G6501: Boss diameter ~" ^ var.bossDiameter ^ "mm"

var numPoints = 3
var probePoints = { vector(var.numPoints, {{{null, null, null}, {null, null, null}},}) }

; 0 deg: start outside on +X, probe inward toward OD
set var.probePoints[0][0][0] = { var.sX + var.bR + var.clearance, var.sY, var.probeZ }
set var.probePoints[0][0][1] = { var.sX + var.bR - var.overtravel, var.sY, var.probeZ }

while { iterations < var.numPoints - 1 }
    var pointNo = { iterations + 1 }
    var probeAngle = { radians(120 * var.pointNo) }
    var sPX = { var.sX + (var.bR + var.clearance) * cos(var.probeAngle) }
    var sPY = { var.sY + (var.bR + var.clearance) * sin(var.probeAngle) }
    set var.probePoints[var.pointNo][0][0] = { var.sPX, var.sPY, var.probeZ }
    var tPX = { var.sX + (var.bR - var.overtravel) * cos(var.probeAngle) }
    var tPY = { var.sY + (var.bR - var.overtravel) * sin(var.probeAngle) }
    set var.probePoints[var.pointNo][0][1] = { var.tPX, var.tPY, var.probeZ }

G6513 I{var.probeI} P{var.probePoints} S{var.startZ} R{var.retries} C0

var result = { global.nxtAbsPos }
var pXY = { vector(3, null) }

while { iterations < #var.result }
    set var.pXY[iterations] = { var.result[iterations][0][0][0], var.result[iterations][0][0][1] }

if { var.pXY[0] == null || var.pXY[1] == null || var.pXY[2] == null }
    abort { "G6501: Missing triangulated hits from G6513" }
if { var.pXY[0][0] == null || var.pXY[0][1] == null }
    abort { "G6501: Null hit 0 from G6513" }
if { var.pXY[1][0] == null || var.pXY[1][1] == null }
    abort { "G6501: Null hit 1 from G6513" }
if { var.pXY[2][0] == null || var.pXY[2][1] == null }
    abort { "G6501: Null hit 2 from G6513" }

; Circle through the raw touches, tip radius applied along each radius (#75)
var tx = { var.pXY[0][0], var.pXY[1][0], var.pXY[2][0] }
var ty = { var.pXY[0][1], var.pXY[1][1], var.pXY[2][1] }
M98 P"nxt-probe-circle-fit.g" X{var.tx} Y{var.ty} S-1
var calculatedCenterX = { global.nxtCircleFit[0] }
var calculatedCenterY = { global.nxtCircleFit[1] }
var avgDiameter = { global.nxtCircleFit[2] }
; Three touches always fit a circle, so check its size against D
var diaLimit = { param.D * 0.25 }
if { abs(var.avgDiameter - param.D) > var.diaLimit }
    abort { "G6501: measured diameter " ^ var.avgDiameter ^ " mm is more than 25% from D" ^ param.D ^ ": check D, and that all three touches were on the boss" }

if { global.nxtProbeResults[var.pSlot] == null || #global.nxtProbeResults[var.pSlot] < 3 }
    set global.nxtProbeResults[var.pSlot] = { vector(#move.axes + 1, 0.0) }

set global.nxtProbeResults[var.pSlot][0] = { var.calculatedCenterX }
set global.nxtProbeResults[var.pSlot][1] = { var.calculatedCenterY }
set global.nxtProbeResults[var.pSlot][#move.axes] = 0.0

; M400, raise to startZ with XY pinned, then G53 G1 to fitted origin XY
M400
echo "G6501: fit X=" ^ var.calculatedCenterX ^ " Y=" ^ var.calculatedCenterY
echo "G6501: jog start X=" ^ var.sX ^ " Y=" ^ var.sY

var parkFeed = { sensors.probes[var.probeI].travelSpeed }
var parkHasA = { #move.axes > 3 }
var parkTripped = { sensors.probes[var.probeI].value[0] != 0 }
if { var.parkTripped }
    var curX = { move.axes[0].machinePosition }
    var curY = { move.axes[1].machinePosition }
    var curZ = { move.axes[2].machinePosition }
    var dX = { var.calculatedCenterX - var.curX }
    var dY = { var.calculatedCenterY - var.curY }
    var mag = { sqrt(var.dX * var.dX + var.dY * var.dY) }
    if { var.mag <= 0 }
        abort { "G6501: Probe triggered at center — cannot clear in place" }
    var diveH = { sensors.probes[var.probeI].diveHeights[0] }
    var step = { var.diveH }
    if { var.step > var.mag }
        set var.step = { var.mag }
    var clrX = { var.curX + (var.dX / var.mag * var.step) }
    var clrY = { var.curY + (var.dY / var.mag * var.step) }
    if { var.parkHasA }
        var curA = { move.axes[3].machinePosition }
        G53 G1 F{var.parkFeed} X{var.clrX} Y{var.clrY} Z{var.curZ} A{var.curA}
    else
        G53 G1 F{var.parkFeed} X{var.clrX} Y{var.clrY} Z{var.curZ}
    M400
    var stillOn = { sensors.probes[var.probeI].value[0] != 0 }
    if { var.stillOn }
        abort { "G6501: Probe still triggered after clear — unsafe to park" }

G90
var pinX = { move.axes[0].machinePosition }
var pinY = { move.axes[1].machinePosition }
var pinA = { 0 }
if { var.parkHasA }
    set var.pinA = { move.axes[3].machinePosition }
    G53 G1 F{var.parkFeed} X{var.pinX} Y{var.pinY} Z{var.startZ} A{var.pinA}
else
    G53 G1 F{var.parkFeed} X{var.pinX} Y{var.pinY} Z{var.startZ}
M400
if { var.parkHasA }
    G53 G1 F{var.parkFeed} X{var.calculatedCenterX} Y{var.calculatedCenterY} Z{var.startZ} A{var.pinA}
else
    G53 G1 F{var.parkFeed} X{var.calculatedCenterX} Y{var.calculatedCenterY} Z{var.startZ}
M400

echo "G6501: Boss center X=" ^ var.calculatedCenterX ^ " Y=" ^ var.calculatedCenterY
echo "G6501: parked machine X=" ^ move.axes[0].machinePosition ^ " Y=" ^ move.axes[1].machinePosition
echo "G6501: Mean diameter ~" ^ var.avgDiameter
echo "G6501: Result index " ^ var.pSlot

; Apply WCS without M6520 G0 (same as G6500 — already parked at center)
if { exists(param.U) && param.U != null }
    if { exists(param.Q) && param.Q != null }
        M98 P"nxt-wcs-apply.g" I{var.pSlot} W{param.U} X1 Y1 Q{param.Q}
    else
        M98 P"nxt-wcs-apply.g" I{var.pSlot} W{param.U} X1 Y1
M98 P"nxt-g38-cancel.g"
