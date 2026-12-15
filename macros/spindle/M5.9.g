; M5.9.g: SPINDLE OFF
;
; USAGE: M5.9 [D<overrideDwellSeconds>]

; Make sure this file is not executed by the secondary motion system
if { !inputs[state.thisInput].active }
    M99

if { exists(param.D) && param.D < 0 }
    abort { "Dwell time must be a positive value!" }

; Wait for all movement to stop before continuing.
M400

; Spindles only need to be stopped if they're actually running.
var spindleID = 0
if { exists(global.nxtSpindleID) && global.nxtSpindleID != null }
    set var.spindleID = { global.nxtSpindleID }

var mainID = { var.spindleID }
var doWait = false

while { iterations < #spindles && !var.doWait }
    ; Ignore unconfigured spindles
    if { spindles[iterations].state == "unconfigured" }
        continue

    set var.doWait = { spindles[iterations].current != 0 }
    ; In case M5.9 should stop a spindle that _isnt_ the one
    ; configured in nxt. We'll calculate the delay time based
    ; on the spindle that is actually running.
    set var.spindleID = { iterations }

; Must calculate dwell time before spindle speed is changed.

; Full nxtSpindleDecelSec (10 s if unset/<=0). D overrides. No RPM scaling.
var dwellTime = 10
if { exists(global.nxtSpindleDecelSec) }
    if { global.nxtSpindleDecelSec != null }
        if { global.nxtSpindleDecelSec > 0 }
            set var.dwellTime = { global.nxtSpindleDecelSec }

; D parameter always overrides the dwell time
if { exists(param.D) }
    set var.dwellTime = { param.D }

; We run M5 unconditionally for safety purposes. If
; the object model is not up to date for whatever
; reason, then this protects us from not stopping
; the spindle when the running gcode expected it to
; be stopped.
M5

; ArborCTL drives the spindle when it has a VFD set up for it. RRF may already
; show it stopped (a pause, or ArborCTL lost the VFD) while ArborCTL hasn't
; confirmed the VFD stopped: check nxt's spindle then too.
if { !var.doWait }
    set var.spindleID = { var.mainID }
var arbor = false
if { exists(global.arborVFDConfig) }
    if { var.spindleID < #global.arborVFDConfig }
        set var.arbor = { global.arborVFDConfig[var.spindleID] != null }
if { var.arbor && !var.doWait }
    if { exists(global.arborVFDCommLost) && global.arborVFDCommLost[var.spindleID] }
        set var.doWait = true
    elif { exists(global.arborVFDCommReady) && global.arborVFDCommReady[var.spindleID] }
        ; Only a connected ArborCTL's reading counts (its status starts as running).
        if { global.arborVFDStatus[var.spindleID] != null && global.arborVFDStatus[var.spindleID][0] }
            set var.doWait = true

; No spindles were running, so don't wait
if { !var.doWait }
    M99

if { !var.arbor }
    if { var.dwellTime > 0 }
        if { !global.nxtExpertMode }
            echo { "nxt: Waiting up to " ^ var.dwellTime ^ "s for spindle #" ^ var.spindleID ^ " stop" }
        G4 S{var.dwellTime}
    M99

; Wait for ArborCTL's daemon to report the VFD stopped ([0] false). Only the
; daemon talks to the VFD: a second caller can lose the VFD's reply and leave
; ArborCTL unable to control it, so there's no direct control call here.
var why = null
if { !exists(global.arborctlLdd) || !global.arborctlLdd }
    set var.why = "ArborCTL hasn''t loaded"
elif { exists(global.nxtDaemonEnabled) && !global.nxtDaemonEnabled }
    set var.why = "nxt''s daemon is paused"
elif { exists(global.arborctlDaemonEnabled) && !global.arborctlDaemonEnabled }
    set var.why = "ArborCTL''s daemon is paused"
elif { !exists(global.arborVFDCommReady) || !global.arborVFDCommReady[var.spindleID] }
    set var.why = "ArborCTL isn''t connected to the VFD"

if { var.why == null }
    if { !global.nxtExpertMode }
        echo { "nxt: Waiting up to " ^ var.dwellTime ^ "s for spindle #" ^ var.spindleID ^ " stop" }
    ; Past the decel time, keep waiting while the VFD's output frequency is still
    ; falling (by more than 1 Hz within 3 s), up to 3 times the decel time. A VFD
    ; that has stopped slowing down, or a reading that no longer changes, ends
    ; the wait at the decel time or 3 s after the last fall.
    var startMs = { state.upTime * 1000 + state.msUpTime }
    var nowMs = { var.startMs }
    var endMs = { var.startMs + var.dwellTime * 1000 }
    var capMs = { var.startMs + var.dwellTime * 3000 }
    var hz = { global.arborVFDStatus[var.spindleID] != null ? global.arborVFDStatus[var.spindleID][2] : 0 }
    var lowHz = { var.hz }
    var fellMs = { var.startMs }
    var told = false
    var stopped = false
    var noReply = false
    while { !var.stopped && !var.noReply && (var.nowMs < var.endMs || (var.nowMs < var.capMs && var.nowMs - var.fellMs < 3000)) }
        if { exists(global.arborVFDCommLost) && global.arborVFDCommLost[var.spindleID] }
            set var.noReply = true
        elif { global.arborVFDStatus[var.spindleID] != null && !global.arborVFDStatus[var.spindleID][0] }
            set var.stopped = true
        else
            if { global.arborVFDStatus[var.spindleID] != null }
                set var.hz = { global.arborVFDStatus[var.spindleID][2] }
            if { var.hz < var.lowHz - 1 }
                set var.lowHz = { var.hz }
                set var.fellMs = { var.nowMs }
            if { !var.told && var.nowMs >= var.endMs }
                set var.told = true
                echo { "nxt: Spindle #" ^ var.spindleID ^ " still slowing down after " ^ var.dwellTime ^ "s (" ^ var.hz ^ " Hz). The spindle decel time may be too short." }
            G4 P250
            set var.nowMs = { state.upTime * 1000 + state.msUpTime }
    if { var.stopped }
        if { !global.nxtExpertMode || var.told }
            echo { "nxt: Spindle #" ^ var.spindleID ^ " stopped after " ^ floor((var.nowMs - var.startMs) / 1000) ^ "s" }
        M99
    if { var.noReply }
        set var.why = "the VFD isn''t responding"
    else
        set var.why = { "the VFD doesn''t report it stopped after " ^ floor((var.nowMs - var.startMs) / 1000) ^ "s (" ^ var.hz ^ " Hz)" }

; Not confirmed stopped. The next step may be a tool change, so wait for the
; operator's OK, except on channels that mustn't block (the daemon runs ArborCTL).
var msg = { "nxt can''t confirm spindle #" ^ var.spindleID ^ " has stopped: " ^ var.why ^ "." }
set var.msg = { var.msg ^ " If it''s turning, stop it at the VFD and wait until it stands still, then press OK." }
var chan = { inputs[state.thisInput].name }
if { var.chan == "Daemon" || var.chan == "Trigger" || var.chan == "Autopause" }
    echo { "nxt: " ^ var.msg }
else
    M291 P{var.msg} R"Spindle not confirmed stopped" S2
