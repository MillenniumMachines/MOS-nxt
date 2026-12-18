; M4.9.g: SPINDLE ON, COUNTER-CLOCKWISE - WAIT FOR SPINDLE TO ACCELERATE
;
; USAGE: M4.9 [S<rpm>] [P<spindleID>] [D<overrideDwellSeconds>]

; Make sure this file is not executed by the secondary motion system
if { !inputs[state.thisInput].active }
    M99

; Validate Spindle ID parameter
if { exists(param.P) && param.P < 0 }
    abort { "Spindle ID must be a positive value!" }

; Allocate Spindle ID
var spindleID = 0
if { exists(param.P) }
    set var.spindleID = { param.P }
elif { exists(global.nxtSpindleID) && global.nxtSpindleID != null }
    set var.spindleID = { global.nxtSpindleID }

; Validate Spindle ID
if { var.spindleID < 0 || var.spindleID > #spindles-1 || spindles[var.spindleID] == null || spindles[var.spindleID].state == "unconfigured" }
    abort { "Spindle ID " ^ var.spindleID ^ " is not valid!" }

; Validate Spindle direction
if { !spindles[var.spindleID].canReverse }
    abort { "Spindle #" ^ var.spindleID ^ " is not configured to allow counter-clockwise rotation!" }

; Validate Spindle Speed parameter
if { exists(param.S) }
    if { param.S < 0 }
        abort { "Spindle speed for spindle #" ^ var.spindleID ^ " must be a positive value!" }

    ; If spindle speed is above 0, make sure it is above
    ; the minimum configured speed for the spindle.
    if { param.S < spindles[var.spindleID].min && param.S > 0 }
        abort { "Spindle speed " ^ param.S ^ " is below minimum configured speed " ^ spindles[var.spindleID].min ^ " on spindle #" ^ var.spindleID ^ "!" }

    if { param.S > spindles[var.spindleID].max }
        abort { "Spindle speed " ^ param.S ^ " exceeds maximum configured speed " ^ spindles[var.spindleID].max ^ " on spindle #" ^ var.spindleID ^ "!" }

; Validate Dwell Time override parameter
if { exists(param.D) && param.D < 0 }
    abort { "Dwell time must be a positive value!" }

; Wait for all movement to stop before continuing.
M400

; Full nxtSpindleAccelSec (10 s if unset/<=0). D overrides. Decel uses nxtSpindleDecelSec.
; No RPM scaling — timeout matches VFD J/K ramp seconds from Apply.
var dwellTime = 10
if { exists(global.nxtSpindleAccelSec) }
    if { global.nxtSpindleAccelSec != null }
        if { global.nxtSpindleAccelSec > 0 }
            set var.dwellTime = { global.nxtSpindleAccelSec }

; D parameter always overrides the dwell time
if { exists(param.D) }
    set var.dwellTime = { param.D }
elif { exists(param.S) }
    ; Slowing down: use full deceleration seconds as the wait ceiling
    if { spindles[var.spindleID].current > param.S }
        set var.dwellTime = 10
        if { exists(global.nxtSpindleDecelSec) }
            if { global.nxtSpindleDecelSec != null }
                if { global.nxtSpindleDecelSec > 0 }
                    set var.dwellTime = { global.nxtSpindleDecelSec }

; ArborCTL drives this spindle when it has a VFD set up for it. Then only ArborCTL's
; daemon talks to the VFD: a second caller can lose the VFD's reply and leave
; ArborCTL unable to control it. nxt waits for the daemon's status instead.
var arbor = false
if { exists(global.arborVFDConfig) }
    if { var.spindleID < #global.arborVFDConfig }
        set var.arbor = { global.arborVFDConfig[var.spindleID] != null }

; Don't start a spindle ArborCTL can't control: the job would cut with it stopped,
; or ArborCTL couldn't stop it. M5 too, in case it's already running.
var arborWhy = null
if { var.arbor }
    if { !exists(global.arborctlLdd) || !global.arborctlLdd }
        set var.arborWhy = "ArborCTL hasn''t loaded"
    elif { exists(global.nxtDaemonEnabled) && !global.nxtDaemonEnabled }
        set var.arborWhy = "nxt''s daemon is paused"
    elif { exists(global.arborctlDaemonEnabled) && !global.arborctlDaemonEnabled }
        set var.arborWhy = "ArborCTL''s daemon is paused"
    elif { !exists(global.arborVFDCommReady) || !global.arborVFDCommReady[var.spindleID] }
        set var.arborWhy = "ArborCTL isn''t connected to the VFD"
    elif { exists(global.arborVFDCommLost) && global.arborVFDCommLost[var.spindleID] }
        set var.arborWhy = "the VFD isn''t responding"
if { var.arborWhy != null }
    M5
    abort { "nxt: Spindle #" ^ var.spindleID ^ " not started: " ^ var.arborWhy ^ ". If it''s turning, stop it at the VFD." }

; All safety checks have now been passed, so we can start the spindle using M4 here.

; Account for all permutations of M4 command
if { exists(param.S) }
    if { exists(param.P) }
        M4 S{param.S} P{param.P}
    else
        M4 S{param.S}
elif { exists(param.P) }
    M4 P{param.P}
else
    M4

; If M4 returns an error, abort.
if { result != 0 }
    abort { "Failed to control Spindle ID " ^ var.spindleID ^ "!" }

if { var.dwellTime <= 0 }
    M99

if { !global.nxtExpertMode }
    echo { "nxt: Waiting up to " ^ var.dwellTime ^ "s for spindle #" ^ var.spindleID ^ " ready" }

if { !var.arbor }
    G4 S{var.dwellTime}
    M99

; Wait for ArborCTL's daemon to report the spindle at speed ([4] stable).
var endMs = { state.upTime * 1000 + state.msUpTime + (var.dwellTime * 1000) }
var gotReady = false
var noReply = false
while { !var.gotReady && !var.noReply && var.endMs > state.upTime * 1000 + state.msUpTime }
    if { exists(global.arborVFDCommLost) && global.arborVFDCommLost[var.spindleID] }
        set var.noReply = true
    elif { global.arborVFDStatus[var.spindleID] != null && global.arborVFDStatus[var.spindleID][4] }
        set var.gotReady = true
    else
        G4 P250

if { var.gotReady }
    if { !global.nxtExpertMode }
        echo { "nxt: Spindle #" ^ var.spindleID ^ " stable" }
    M99

; Running but not yet at speed: carry on, as before.
var vfdRun = false
if { !var.noReply && global.arborVFDStatus[var.spindleID] != null }
    set var.vfdRun = { global.arborVFDStatus[var.spindleID][0] }
if { var.vfdRun }
    echo { "nxt: Spindle #" ^ var.spindleID ^ " not at speed after " ^ var.dwellTime ^ "s — continuing" }
    M99

; Not confirmed running: stop the job rather than cut with the spindle stopped.
M5
var why = { var.noReply ? "the VFD isn''t responding" : "the VFD doesn''t report it running" }
abort { "nxt: Spindle #" ^ var.spindleID ^ " not started after " ^ var.dwellTime ^ "s: " ^ var.why ^ ". If it''s turning, stop it at the VFD." }
