; G6600.g: WORKPIECE PROBING GATEWAY (CAM post-processor)
;
; Pauses CAM setup for operator WCS probing. W is 0-indexed (W0=G54). Omit W = current workplace.
; If live G10 L2 XYZ look set: Use existing / Reprobe / Cancel (no tip wait).
; Reprobe (or no origin yet) lists the probe cycles; the guided cycle chosen runs on this WCS.
; The list comes back after each cycle (e.g. Rectangle block for X/Y, then Single surface
; for Z) until Done. DWC shows the box as a modal dialog, so probing has to start from here.
; Probe tool-ready runs before each cycle, not on Skip / Use existing.
;
; USAGE: G6600 [W<0..8>]

if { !inputs[state.thisInput].active }
    M99

if { !global.nxtFeatureTouchProbe }
    abort { "G6600: Touch probe feature not enabled" }

if { global.nxtTouchProbeID == null }
    abort { "G6600: nxtTouchProbeID not configured" }

; RRF 3.7+: prefer motionSystems[0].workplaceNumber (move.workplaceNumber is obsolete).
var wcsNum = 1
if { exists(move.motionSystems) && #move.motionSystems > 0 }
    set var.wcsNum = { move.motionSystems[0].workplaceNumber + 1 }
if { exists(param.W) && param.W != null }
    if { param.W < 0 || param.W > 8 }
        abort { "G6600: W must be 0-8 (G54..G59.3)" }
    set var.wcsNum = { param.W + 1 }

var wcsG = { 53 + var.wcsNum }
var wpIdx = { var.wcsNum - 1 }
echo "G6600: Workpiece probing for WCS G" ^ var.wcsG

var offX = null
var offY = null
var offZ = null
if { #move.axes >= 3 }
    if { var.wpIdx < #move.axes[0].workplaceOffsets }
        set var.offX = { move.axes[0].workplaceOffsets[var.wpIdx] }
    if { var.wpIdx < #move.axes[1].workplaceOffsets }
        set var.offY = { move.axes[1].workplaceOffsets[var.wpIdx] }
    if { var.wpIdx < #move.axes[2].workplaceOffsets }
        set var.offZ = { move.axes[2].workplaceOffsets[var.wpIdx] }

var xyzSet = false
if { var.offX != null && var.offY != null && var.offZ != null }
    var near0X = { abs(var.offX) < 0.01 }
    var near0Y = { abs(var.offY) < 0.01 }
    var near0Z = { abs(var.offZ) < 0.01 }
    var allZero = { var.near0X && var.near0Y && var.near0Z }
    if { !var.allZero }
        set var.xyzSet = true

if { var.xyzSet }
    var keepMsgA = { "WCS G" ^ var.wcsG ^ " already has XY and Z origins. " }
    var keepMsgB = { var.keepMsgA ^ "Use them, reprobe, or cancel." }
    M291 P{var.keepMsgB} R"Workpiece WCS" S4 K{"Use existing","Reprobe","Cancel"} F0
    if { input == 2 }
        abort { "G6600: Workpiece probing cancelled" }
    if { input == 0 }
        echo "G6600: Using existing WCS G" ^ var.wcsG ^ " origins"
        M99

; Probe cycle menu, as in MillenniumOS: index 0-8 runs a cycle, 9 is Skip (Done once
; something was probed), 10 is Cancel.
var probed = false
var pick = 0
var menuMsg = ""
; Vise corner: G6520 probes the top straight down from the jog point, searching C + O, then
; the sides L below that top. C and L come from prompts with G6520.1's defaults (nxtClearance
; and nxtOvertravel); without C, G6520 would search only its own 5 + 2 mm.
var depth = 2.0
var nxtJogMsgA = "Please jog the probe <b>OVER</b> the top of the part, just inside the vise corner, and press <b>OK</b>.<br/>"
var nxtJogMsgB = { var.nxtJogMsgA ^ "<b>CAUTION</b>: The top is probed straight down from there." }
var cnr = 0
var defH = 100
var defI = 100
var faceH = 0
var faceI = 0
var zDist = 10.0
var hMsg = "Approximate part length along X (mm)."
var iMsg = "Approximate part length along Y (mm)."
var zMsgA = { "Distance to probe down to the top surface (mm). It searches this far plus " ^ global.nxtOvertravel ^ " mm overtravel. " }
var zMsg = { var.zMsgA ^ "The side probes also start this far out from where you jogged." }
var dMsg = "Depth below the top surface to probe the sides at (mm). The probe goes down this far beside the part, then probes inwards."
while true
    if { !var.probed }
        set var.menuMsg = { "Pick a probe cycle for WCS G" ^ var.wcsG ^ ". The list comes back afterwards, " }
        set var.menuMsg = { var.menuMsg ^ "e.g. Rectangle block for X/Y, then Single surface for Z." }
        M291 P{var.menuMsg} R"Workpiece probe" S4 K{"Vise corner","Rectangle block","Rectangle pocket","Bore","Boss","Web","Pocket","Outside corner","Single surface","Skip","Cancel"} F0
    else
        set var.menuMsg = { "WCS G" ^ var.wcsG ^ " origin is now X" ^ move.axes[0].workplaceOffsets[var.wpIdx] }
        set var.menuMsg = { var.menuMsg ^ " Y" ^ move.axes[1].workplaceOffsets[var.wpIdx] ^ " Z" ^ move.axes[2].workplaceOffsets[var.wpIdx] }
        set var.menuMsg = { var.menuMsg ^ ". Run another cycle, or Done to continue." }
        M291 P{var.menuMsg} R"Workpiece probe" S4 K{"Vise corner","Rectangle block","Rectangle pocket","Bore","Boss","Web","Pocket","Outside corner","Single surface","Done","Cancel"} F9
    set var.pick = { input }
    if { var.pick == 10 }
        abort { "G6600: Workpiece probing cancelled" }
    if { var.pick == 9 }
        break

    ; Fit and select the probe (cancelled change stops here, #77)
    M98 P"nxt-probe-tool-ready.g"

    if { var.pick == 0 }
        M291 P{var.nxtJogMsgB} R"Workpiece probe" X1 Y1 Z1 J2 T0 S3
        if { result != 0 }
            abort { "G6600: Vise corner probing cancelled" }

        M98 P"nxt-m291-corners.g" R"Vise corner" Q1 F0
        if { result != 0 }
            abort { "G6600: Vise corner probing cancelled" }
        set var.cnr = { input }
        if { var.cnr < 0 || var.cnr > 3 }
            abort { "G6600: Corner N must be 0-3" }

        set var.defH = 100
        set var.defI = 100
        if { exists(global.nxtWPDims) && global.nxtWPDims != null }
            if { var.wpIdx < #global.nxtWPDims }
                if { global.nxtWPDims[var.wpIdx] != null }
                    if { global.nxtWPDims[var.wpIdx][0] != null }
                        set var.defH = { global.nxtWPDims[var.wpIdx][0] }
                    if { global.nxtWPDims[var.wpIdx][1] != null }
                        set var.defI = { global.nxtWPDims[var.wpIdx][1] }

        M291 P{var.hMsg} R"Vise corner" J2 T0 S6 F{var.defH}
        if { result != 0 }
            abort { "G6600: Vise corner probing cancelled" }
        set var.faceH = { input }
        if { var.faceH <= 0 }
            abort { "G6600: Length along X (H) must be positive" }

        M291 P{var.iMsg} R"Vise corner" J2 T0 S6 F{var.defI}
        if { result != 0 }
            abort { "G6600: Vise corner probing cancelled" }
        set var.faceI = { input }
        if { var.faceI <= 0 }
            abort { "G6600: Length along Y (I) must be positive" }

        M291 P{var.zMsg} R"Vise corner" J2 T0 S6 F{global.nxtClearance}
        if { result != 0 }
            abort { "G6600: Vise corner probing cancelled" }
        set var.zDist = { input }
        if { var.zDist <= 0 }
            abort { "G6600: Probe distance must be positive" }

        M291 P{var.dMsg} R"Vise corner" J2 T0 S6 F{global.nxtOvertravel}
        if { result != 0 }
            abort { "G6600: Vise corner probing cancelled" }
        set var.depth = { input }
        if { var.depth <= 0 }
            abort { "G6600: Side probe depth must be positive" }

        echo "G6600: Running G6520 vise corner U" ^ var.wcsNum ^ " N" ^ var.cnr
        G6520 U{var.wcsNum} N{var.cnr} L{var.depth} H{var.faceH} I{var.faceI} C{var.zDist} O{global.nxtOvertravel}
    elif { var.pick == 1 }
        G6503.1 W{var.wpIdx}
    elif { var.pick == 2 }
        G6502.1 W{var.wpIdx}
    elif { var.pick == 3 }
        G6500.1 W{var.wpIdx}
    elif { var.pick == 4 }
        G6501.1 W{var.wpIdx}
    elif { var.pick == 5 }
        G6504.1 W{var.wpIdx}
    elif { var.pick == 6 }
        G6505.1 W{var.wpIdx}
    elif { var.pick == 7 }
        G6508.1 W{var.wpIdx}
    elif { var.pick == 8 }
        G6510.1 W{var.wpIdx}
    else
        abort { "G6600: Unknown probe cycle " ^ var.pick }
    set var.probed = true

if { !var.probed }
    echo "G6600: Skipped — ensure WCS G" ^ var.wcsG ^ " is set before cutting"
    M99

echo "G6600: WCS G" ^ var.wcsG ^ " probing complete"
