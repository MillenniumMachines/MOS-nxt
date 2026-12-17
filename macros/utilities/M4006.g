; M4006.g: REQUIRE TOUCH-PROBE DEFLECTION CALIBRATED
;
; When nxtFeatureTouchProbe is on, abort unless nxtProbeDeflection is a
; non-zero {X,Y,Z} vector with X or Y calibrated (factory {0,0,0} / null = not
; calibrated). Z channel is unused (may be 0). Called from M4005 after version
; check so CAM jobs cannot start without XY D.
;
; Then, if Calibration recorded the X/Y steps/mm and backlash the deflection was
; measured with (nxtProbeDeflectionBasis), warn when they've changed since. The
; job still starts: the deflection is out of date, not missing.

if { !inputs[state.thisInput].active }
    M99

if { !exists(global.nxtFeatureTouchProbe) || !global.nxtFeatureTouchProbe }
    M99

if { !exists(global.nxtProbeDeflection) || global.nxtProbeDeflection == null }
    abort { "M4006: Probe deflection not measured. In Calibration, measure the 1-2-3 block in position 1." }

if { #global.nxtProbeDeflection < 3 }
    abort { "M4006: nxtProbeDeflection must be {X,Y,Z}. In Calibration, measure the 1-2-3 block in position 1." }

var dx = { global.nxtProbeDeflection[0] }
var dy = { global.nxtProbeDeflection[1] }
var dz = { global.nxtProbeDeflection[2] }
if { var.dx == 0 && var.dy == 0 && var.dz == 0 }
    abort { "M4006: Probe deflection is the factory zero. In Calibration, measure the 1-2-3 block in position 1." }

; Out of date: steps/mm differs by more than 0.01%, or backlash by more than 0.002 mm
; (0.0025 here: the object model gives backlash to 3 decimals, so this is 0.002 without
; float rounding). The same limits as the Calibration panel.
if { exists(global.nxtProbeDeflectionBasis) && global.nxtProbeDeflectionBasis != null }
    if { #global.nxtProbeDeflectionBasis >= 4 }
        var basis = { global.nxtProbeDeflectionBasis }
        var stale = false
        if { abs(move.axes[0].stepsPerMm - var.basis[0]) > 0.0001 * abs(var.basis[0]) }
            set var.stale = true
        if { abs(move.axes[1].stepsPerMm - var.basis[1]) > 0.0001 * abs(var.basis[1]) }
            set var.stale = true
        if { abs(move.axes[0].backlash - var.basis[2]) > 0.0025 }
            set var.stale = true
        if { abs(move.axes[1].backlash - var.basis[3]) > 0.0025 }
            set var.stale = true
        if { var.stale }
            echo "M4006: Warning: the probe deflection was measured with other steps/mm or backlash. In Calibration, measure the 1-2-3 block in position 1 again."
