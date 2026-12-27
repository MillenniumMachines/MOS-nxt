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

; ArborCTL drives this spindle when it has a VFD set up for it. Then only ArborCTL's
; daemon talks to the VFD: a second caller can lose the VFD's reply and leave
; ArborCTL unable to control it. nxt waits for the daemon's status instead.
var arbor = false
if { exists(global.arborVFDConfig) }
    if { var.spindleID < #global.arborVFDConfig }
        set var.arbor = { global.arborVFDConfig[var.spindleID] != null }

; Wait up to the ramp time: ArborCTL's when it drives the spindle, as ArborCTL writes
; it to the VFD (#183), else nxtSpindleAccelSec / nxtSpindleDecelSec; 10 s if unset
; or <= 0. D overrides. No RPM scaling: the VFD's ramp time is for its full speed.
var accelSec = 10
var decelSec = 10
if { exists(global.nxtSpindleAccelSec) }
    if { global.nxtSpindleAccelSec != null }
        if { global.nxtSpindleAccelSec > 0 }
            set var.accelSec = { global.nxtSpindleAccelSec }
if { exists(global.nxtSpindleDecelSec) }
    if { global.nxtSpindleDecelSec != null }
        if { global.nxtSpindleDecelSec > 0 }
            set var.decelSec = { global.nxtSpindleDecelSec }
if { var.arbor && exists(global.arborWizardRamp) }
    if { var.spindleID < #global.arborWizardRamp }
        if { global.arborWizardRamp[var.spindleID] != null }
            if { global.arborWizardRamp[var.spindleID][0] > 0 }
                set var.accelSec = { global.arborWizardRamp[var.spindleID][0] }
            if { global.arborWizardRamp[var.spindleID][1] > 0 }
                set var.decelSec = { global.arborWizardRamp[var.spindleID][1] }

var dwellTime = { var.accelSec }
var rampName = "accel"
if { exists(param.D) }
    set var.dwellTime = { param.D }
elif { exists(param.S) }
    ; Slowing down: wait up to the deceleration time
    if { spindles[var.spindleID].current > param.S }
        set var.dwellTime = { var.decelSec }
        set var.rampName = "decel"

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

; Daemon passes before the M4: only an ArborCTL reading from 3 passes on counts (below).
var passes0 = -1
if { exists(global.nxtDaemonPasses) }
    set var.passes0 = { global.nxtDaemonPasses }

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

; Wait for ArborCTL's daemon to report the spindle at speed ([4] stable). Only a
; reading from 3 daemon passes after the M4 counts: the pass under way at the M4 may
; have read the VFD before it, and the next one may read it before sending the M4.
; On a busy machine a pass took about 2 s, longer than the ramp time, so wait past
; the ramp time for that reading, at most 20 s more (#182).
; Past the ramp time, keep waiting while the VFD's speed is still changing (by more
; than 60 RPM within 3 s), up to 3 times the ramp time or 30 s, whichever is longer, so
; the job doesn't cut before the spindle is at speed (#194). Changes within 5% of the
; commanded speed don't count: M7000 varies the speed all the time.
var startMs = { state.upTime * 1000 + state.msUpTime }
var nowMs = { var.startMs }
var endMs = { var.startMs + var.dwellTime * 1000 }
var staleMs = { var.endMs + 20000 }
var capMs = { var.startMs + max(var.dwellTime * 3000, 30000) }
var rpm = { global.arborVFDStatus[var.spindleID] != null ? abs(global.arborVFDStatus[var.spindleID][3]) : 0 }
var lastRpm = { var.rpm }
var movedMs = { var.startMs - 3000 }
var cmdRpm = 0
var told = false
var fresh = { var.passes0 < 0 }
var gotReady = false
var noReply = false
var waiting = true
while { var.waiting }
    if { !var.fresh }
        set var.fresh = { global.nxtDaemonPasses - var.passes0 >= 3 }
    if { exists(global.arborVFDCommLost) && global.arborVFDCommLost[var.spindleID] }
        set var.noReply = true
        set var.waiting = false
    elif { var.fresh && global.arborVFDStatus[var.spindleID] != null && global.arborVFDStatus[var.spindleID][4] }
        set var.gotReady = true
        set var.waiting = false
    else
        if { global.arborVFDStatus[var.spindleID] != null }
            set var.rpm = { abs(global.arborVFDStatus[var.spindleID][3]) }
        if { abs(var.rpm - var.lastRpm) > 60 }
            set var.lastRpm = { var.rpm }
            set var.cmdRpm = { abs(spindles[var.spindleID].active) }
            if { abs(var.rpm - var.cmdRpm) > var.cmdRpm * 0.05 }
                set var.movedMs = { var.nowMs }
        if { var.nowMs >= var.endMs && (var.fresh || var.nowMs >= var.staleMs) && (var.nowMs >= var.capMs || var.nowMs - var.movedMs >= 3000) }
            set var.waiting = false
        else
            if { !var.told && var.fresh && var.nowMs >= var.endMs }
                set var.told = true
                var hint = { "The spindle " ^ var.rampName ^ " time may be too short." }
                echo { "nxt: Spindle #" ^ var.spindleID ^ " still changing speed after " ^ var.dwellTime ^ "s (" ^ floor(var.rpm) ^ " RPM). " ^ var.hint }
            G4 P250
            set var.nowMs = { state.upTime * 1000 + state.msUpTime }

if { var.gotReady }
    if { !global.nxtExpertMode || var.told }
        echo { "nxt: Spindle #" ^ var.spindleID ^ " stable after " ^ floor((var.nowMs - var.startMs) / 1000) ^ "s" }
    M99

; The ramp time, or how long it waited if it waited longer for ArborCTL.
var waited = { var.dwellTime }
if { var.nowMs - var.endMs >= 500 }
    set var.waited = { floor((var.nowMs - var.startMs) / 1000) }

; Running, but not at speed and no longer getting there: carry on with a warning.
var vfdRun = false
if { var.fresh && !var.noReply && global.arborVFDStatus[var.spindleID] != null }
    set var.vfdRun = { global.arborVFDStatus[var.spindleID][0] }
if { var.vfdRun }
    echo { "nxt: Spindle #" ^ var.spindleID ^ " not at speed after " ^ var.waited ^ "s (" ^ floor(var.rpm) ^ " RPM) — continuing" }
    M99

; Not confirmed running: stop the job rather than cut with the spindle stopped.
M5
var why = "the VFD doesn''t report it running"
if { var.noReply }
    set var.why = "the VFD isn''t responding"
elif { !var.fresh }
    set var.why = "ArborCTL hasn''t read the VFD since the M4 (nxt''s daemon is slow or stuck)"
abort { "nxt: Spindle #" ^ var.spindleID ^ " not started after " ^ var.waited ^ "s: " ^ var.why ^ ". If it''s turning, stop it at the VFD." }
