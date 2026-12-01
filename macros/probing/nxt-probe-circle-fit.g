; nxt-probe-circle-fit.g: CIRCLE FROM 3 RAW TOUCHES, TIP RADIUS APPLIED RADIALLY
;
; Used by G6500 (bore) and G6501 (boss) with G6513's raw touches (C0).
;
; G6513 applies the effective tip radius (tip radius minus deflection, per axis)
; along each approach line. G6500/G6501 approach along rays from the jog start, so
; unless the start is the centre that isn't the radius, and the centre and
; diameter shifted with the start position (#75). The ball centres at trigger lie
; on a circle concentric with the feature, so:
;   pass 0: circumcentre of the raw touches;
;   then:   apply the effective radius along each touch's radius from that centre
;           (outward for a bore, inward for a boss) and take the circumcentre again.
; Three passes: the centre only moves after the first when X and Y deflection differ.
;
; USAGE: M98 P"nxt-probe-circle-fit.g" X{x0, x1, x2} Y{y0, y1, y2} S<1|-1>
;   X/Y: raw touch positions (machine mm)
;   S:   1 = bore (the wall is outward of each touch), -1 = boss (inward)
; Result: global.nxtCircleFit = { centreX, centreY, diameter, radius spread }

if { !inputs[state.thisInput].active }
    M99

if { !exists(param.X) || !exists(param.Y) || #param.X != 3 || #param.Y != 3 }
    abort { "nxt-probe-circle-fit: X and Y need 3 points each" }
if { !exists(param.S) || (param.S != 1 && param.S != -1) }
    abort { "nxt-probe-circle-fit: S must be 1 (bore) or -1 (boss)" }
if { state.currentTool < 0 || state.currentTool >= #global.nxtTT || global.nxtTT[state.currentTool] == null }
    abort { "nxt-probe-circle-fit: no tool table row for the selected tool" }

; Effective tip radius per axis, as G6513
var trX = { global.nxtTT[state.currentTool][0] - global.nxtTT[state.currentTool][1][0] }
var trY = { global.nxtTT[state.currentTool][0] - global.nxtTT[state.currentTool][1][1] }

; Points to fit: the raw touches first, then the compensated ones
var qx = { vector(3, 0.0) }
var qy = { vector(3, 0.0) }
while { iterations < 3 }
    set var.qx[iterations] = { param.X[iterations] }
    set var.qy[iterations] = { param.Y[iterations] }

var cx = 0.0
var cy = 0.0
while { iterations < 3 }
    var pass = { iterations }
    ; Circumcentre: A = Q1 - Q0, B = Q2 - Q0
    var ax = { var.qx[1] - var.qx[0] }
    var ay = { var.qy[1] - var.qy[0] }
    var bx = { var.qx[2] - var.qx[0] }
    var by = { var.qy[2] - var.qy[0] }
    var d = { 2 * (var.ax * var.by - var.ay * var.bx) }
    if { abs(var.d) < 1e-7 }
        abort { "nxt-probe-circle-fit: degenerate fit (collinear touches) — check D/O/centering" }
    var ma = { var.ax * var.ax + var.ay * var.ay }
    var mb = { var.bx * var.bx + var.by * var.by }
    set var.cx = { var.qx[0] + (var.by * var.ma - var.ay * var.mb) / var.d }
    set var.cy = { var.qy[0] + (var.ax * var.mb - var.bx * var.ma) / var.d }
    if { var.pass < 2 }
        ; Effective radius along each touch's radius from this centre
        while { iterations < 3 }
            var nx = { param.X[iterations] - var.cx }
            var ny = { param.Y[iterations] - var.cy }
            var len = { sqrt(var.nx * var.nx + var.ny * var.ny) }
            if { var.len < 0.001 }
                abort { "nxt-probe-circle-fit: a touch is at the fitted centre — check D/O/centering" }
            var rEff = { sqrt(var.trX * var.nx * var.trX * var.nx + var.trY * var.ny * var.trY * var.ny) / var.len }
            set var.qx[iterations] = { param.X[iterations] + param.S * var.rEff * var.nx / var.len }
            set var.qy[iterations] = { param.Y[iterations] + param.S * var.rEff * var.ny / var.len }

; Radii of the compensated points from the final centre
var rMin = 1000000.0
var rMax = 0.0
var rSum = 0.0
while { iterations < 3 }
    var rx = { var.qx[iterations] - var.cx }
    var ry = { var.qy[iterations] - var.cy }
    var r = { sqrt(var.rx * var.rx + var.ry * var.ry) }
    set var.rSum = { var.rSum + var.r }
    if { var.r < var.rMin }
        set var.rMin = { var.r }
    if { var.r > var.rMax }
        set var.rMax = { var.r }
    echo { "nxt-probe-circle-fit: r" ^ iterations ^ "=" ^ var.r }
var dia = { 2 * var.rSum / 3 }

if { !exists(global.nxtCircleFit) }
    global nxtCircleFit = { vector(4, 0.0) }
set global.nxtCircleFit = { var.cx, var.cy, var.dia, var.rMax - var.rMin }
