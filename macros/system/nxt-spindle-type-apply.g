; nxt-spindle-type-apply.g
; How the VFD's run inputs are wired: M950 R<nxtSpindleID> T<nxtSpindleType> (#29).
;   0 = enable + direction (RRF default)
;   1 = forward + reverse: separate FOR / REV run inputs. With 0, M4 turns both inputs on
;       and the VFD shows REV but doesn't run, with no error.
; nxtSpindleType comes from Configuration (nxt-user-vars.g); declared on use, so it may be
; missing. Missing or null leaves the machine's spindle config as it is.
; Called by nxt.g after the board pack (which defines the spindle) and by Configuration when
; the setting changes. RRF marks the spindle stopped on M950 without switching its outputs,
; so this only sends it while the spindle is stopped.

if { !exists(global.nxtSpindleType) || global.nxtSpindleType == null }
    M99

if { global.nxtSpindleType != 0 && global.nxtSpindleType != 1 }
    echo { "nxt: nxtSpindleType must be 0 (enable + direction) or 1 (forward + reverse), not " ^ global.nxtSpindleType }
    M99

var sid = 0
if { exists(global.nxtSpindleID) && global.nxtSpindleID != null }
    set var.sid = global.nxtSpindleID

if { var.sid < 0 || var.sid >= #spindles || spindles[var.sid] == null || spindles[var.sid].state == "unconfigured" }
    echo { "nxt: spindle " ^ var.sid ^ " isn''t configured; VFD run inputs (nxtSpindleType) not set" }
    M99

if { spindles[var.sid].state != "stopped" }
    echo { "nxt: spindle " ^ var.sid ^ " is running; VFD run inputs not changed (stop it first)" }
    M99

M950 R{var.sid} T{global.nxtSpindleType}
if { global.nxtSpindleType == 1 }
    echo { "nxt: spindle " ^ var.sid ^ " VFD run inputs: forward + reverse (M950 T1)" }
else
    echo { "nxt: spindle " ^ var.sid ^ " VFD run inputs: enable + direction (M950 T0)" }
