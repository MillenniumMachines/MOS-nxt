; M7001.g: DISABLE VSSC
;
; USAGE: M7001

if { !inputs[state.thisInput].active }
    M99

set global.nxtVSEnabled = false

var sid = 0
if { exists(global.nxtSpindleID) && global.nxtSpindleID != null }
    set var.sid = { global.nxtSpindleID }

var restore = false
var spState = "unconfigured"
if { var.sid >= 0 && var.sid < #spindles }
    if { spindles[var.sid] != null }
        set var.spState = { spindles[var.sid].state }
        if { var.spState == "forward" || var.spState == "reverse" }
            if { global.nxtVSPS > 0 }
                set var.restore = true

; Only with a tool selected, as in nxt-run-vssc.g: M568 F leaves a stopped spindle off,
; where M3 / M4 would start it again if a stop landed in between. With no tool selected
; the tick never changed the speed, so there is nothing to restore.
if { var.restore && state.currentTool >= 0 && state.currentTool < limits.tools }
    M568 F{global.nxtVSPS}

set global.nxtVSPT = 0
set global.nxtVSPS = 0
set global.nxtVSJob = false
