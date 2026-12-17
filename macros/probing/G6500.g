; G6500.g: BORE PROBE (CIRCULAR BORE)
;
; Three triangulated inward touches at 0/120/240 deg via G6513 (same geometry
; family as G6500.1). nxt-probe-circle-fit.g fits the circle through the raw
; touches (G6513 C0) and applies the tip radius along each radius, so the centre
; doesn't depend on where the probe starts (#75).
; Stays at dive Z between touches (D1 H1). After fit: M400, raise to startZ
; with XY pinned, then G53 G1 to circumcenter XY. G10 uses the fit (work X0 Y0).
;
; USAGE: G6500 P|U D<diameter> L<depth> [F] [R] [O] [Q]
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
    abort { "G6500: Touch probe feature not enabled" }

if { global.nxtTouchProbeID == null }
    abort { "G6500: Touch probe ID not configured" }

if { state.currentTool != global.nxtProbeToolID }
    abort { "G6500: Touch probe (T" ^ global.nxtProbeToolID ^ ") must be selected" }

if { sensors.probes[global.nxtTouchProbeID].value[0] != 0 }
    abort { "G6500: Probe already triggered — clear stylus before starting" }

var pSlot = null
if { exists(param.U) && param.U != null }
    if { param.U < 1 || param.U > 9 }
        abort { "G6500: U must be 1-9" }
    set var.pSlot = { param.U - 1 }
elif { exists(param.P) && param.P != null }
    set var.pSlot = { param.P }
else
    abort { "G6500: P or U is required" }

if { var.pSlot < 0 || var.pSlot >= #global.nxtProbeResults }
    abort { "G6500: Result slot out of range" }

if { !exists(param.D) || param.D == null || param.D <= 0 }
    abort { "G6500: Diameter D is required and must be positive" }

if { !exists(param.L) || param.L == null || param.L <= 0 }
    abort { "G6500: Depth L is required and must be positive" }

var retries = { exists(param.R) ? param.R : global.nxtProbeInnerSampleCount }
var boreDiameter = { param.D }
var toolR = 0
if { state.currentTool <= limits.tools-1 && state.currentTool >= 0 }
    set var.toolR = { global.nxtTT[state.currentTool][0] }
var overtravel = { (exists(param.O) ? param.O : 2.0) - var.toolR }
var probeDepth = { param.L }
var probeI = { global.nxtTouchProbeID }

echo "G6500: Starting bore probe (3-point triangulation at 120 deg)"

; Capture jogged machine pose — L drops from startZ (no park / no raise)
M5000
var sX = { global.nxtAbsPos[0] }
var sY = { global.nxtAbsPos[1] }
var startZ = { global.nxtAbsPos[2] }
var probeZ = { var.startZ - var.probeDepth }

echo "G6500: startZ=" ^ var.startZ ^ " L=" ^ var.probeDepth ^ " diveZ=" ^ var.probeZ
echo "G6500: Bore diameter ~" ^ var.boreDiameter ^ "mm"

; Bore radius + overtravel = radial target from approximate center
var bR = { var.boreDiameter / 2 }
var numPoints = 3
var probePoints = { vector(var.numPoints, {{{null, null, null}, {null, null, null}},}) }

; 0 deg: start at center, probe toward +X wall
set var.probePoints[0][0][0] = { var.sX, var.sY, var.probeZ }
set var.probePoints[0][0][1] = { var.sX + var.bR + var.overtravel, var.sY, var.probeZ }

while { iterations < var.numPoints - 1 }
    var pointNo = { iterations + 1 }
    var probeAngle = { radians(120 * var.pointNo) }
    set var.probePoints[var.pointNo][0][0] = { var.sX, var.sY, var.probeZ }
    var tX = { var.sX + (var.bR + var.overtravel) * cos(var.probeAngle) }
    var tY = { var.sY + (var.bR + var.overtravel) * sin(var.probeAngle) }
    set var.probePoints[var.pointNo][0][1] = { var.tX, var.tY, var.probeZ }

; Stay at dive Z between touches (D1 H1). G6513 uses G6512.1 under the hood.
G6513 I{var.probeI} P{var.probePoints} S{var.startZ} D1 H1 R{var.retries} C0

; G6513 C0 leaves the raw touches in nxtAbsPos
var result = { global.nxtAbsPos }
var pXY = { vector(3, null) }

while { iterations < #var.result }
    set var.pXY[iterations] = { var.result[iterations][0][0][0], var.result[iterations][0][0][1] }

if { var.pXY[0] == null || var.pXY[1] == null || var.pXY[2] == null }
    abort { "G6500: Missing triangulated hits from G6513" }
if { var.pXY[0][0] == null || var.pXY[0][1] == null }
    abort { "G6500: Null hit 0 from G6513" }
if { var.pXY[1][0] == null || var.pXY[1][1] == null }
    abort { "G6500: Null hit 1 from G6513" }
if { var.pXY[2][0] == null || var.pXY[2][1] == null }
    abort { "G6500: Null hit 2 from G6513" }

; Circle through the raw touches, tip radius applied along each radius (#75)
var tx = { var.pXY[0][0], var.pXY[1][0], var.pXY[2][0] }
var ty = { var.pXY[0][1], var.pXY[1][1], var.pXY[2][1] }
M98 P"nxt-probe-circle-fit.g" X{var.tx} Y{var.ty} S1
var calculatedCenterX = { global.nxtCircleFit[0] }
var calculatedCenterY = { global.nxtCircleFit[1] }
var avgDiameter = { global.nxtCircleFit[2] }
; Three touches always fit a circle, so check its size against D
var diaLimit = { param.D * 0.25 }
if { abs(var.avgDiameter - param.D) > var.diaLimit }
    abort { "G6500: measured diameter " ^ var.avgDiameter ^ " mm is more than 25% from D" ^ param.D ^ ": check D, and that all three touches were on the bore wall" }

if { global.nxtProbeResults[var.pSlot] == null || #global.nxtProbeResults[var.pSlot] < 3 }
    set global.nxtProbeResults[var.pSlot] = { vector(#move.axes + 1, 0.0) }

set global.nxtProbeResults[var.pSlot][0] = { var.calculatedCenterX }
set global.nxtProbeResults[var.pSlot][1] = { var.calculatedCenterY }
set global.nxtProbeResults[var.pSlot][#move.axes] = 0.0

; M400, raise to startZ with XY pinned, then G53 G1 to fitted origin XY
M400
echo "G6500: fit X=" ^ var.calculatedCenterX ^ " Y=" ^ var.calculatedCenterY
echo "G6500: jog start X=" ^ var.sX ^ " Y=" ^ var.sY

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
        abort { "G6500: Probe triggered at center — cannot clear in place" }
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
        abort { "G6500: Probe still triggered after clear — unsafe to park" }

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

echo "G6500: Bore center X=" ^ var.calculatedCenterX ^ " Y=" ^ var.calculatedCenterY
echo "G6500: parked machine X=" ^ move.axes[0].machinePosition ^ " Y=" ^ move.axes[1].machinePosition
echo "G6500: Mean diameter (from 3 radii) ~" ^ var.avgDiameter
echo "G6500: Result index " ^ var.pSlot

; Apply WCS without M6520 G0 (avoids post-center rapid off feature)
if { exists(param.U) && param.U != null }
    if { exists(param.Q) && param.Q != null }
        M98 P"nxt-wcs-apply.g" I{var.pSlot} W{param.U} X1 Y1 Q{param.Q}
    else
        M98 P"nxt-wcs-apply.g" I{var.pSlot} W{param.U} X1 Y1
M98 P"nxt-g38-cancel.g"
