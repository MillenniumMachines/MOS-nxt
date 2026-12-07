; resume.g - RESUME CURRENT JOB

; Make sure spindle is parked in Z
G27 Z1

; Reload the last tool used. If that tool change is cancelled, don't resume (#44).
; RRF is "resuming" here: it refuses M25 and M0, and once resume.g ends it moves
; back to the pause point and carries on with the job. nxt-tc-cancelled.g keeps the
; flag set while resuming, and the cancelled change left the old tool or none
; selected, so T R1 is a full tool change again (tfree / tpre clear the flag first).
if { exists(global.nxtToolChangeCancelled) }
    set global.nxtToolChangeCancelled = false
T R1
var nxtRsMsg = "The tool change was cancelled. RRF can''t pause the job again from here,"
set var.nxtRsMsg = { var.nxtRsMsg ^ " and resuming would run it without its tool. Change the tool to resume," }
set var.nxtRsMsg = { var.nxtRsMsg ^ " or stop the machine (emergency stop: the job is lost)." }
while { exists(global.nxtToolChangeCancelled) && global.nxtToolChangeCancelled }
    M291 P{var.nxtRsMsg} R"Resume: tool change cancelled" S4 K{"Change tool","Emergency stop"} F0
    if { input != 0 }
        ; M999, not M112: after M112 the board stays halted, nxt's daemon loop then
        ; floods it with "Machine is halted" errors, and DWC can't reconnect to reset
        ; it (power cycle needed). M999 restarts the board, which stops everything,
        ; as DWC's emergency stop does (M112 then M999).
        echo "resume.g: tool change cancelled — emergency stop"
        M999
    T R1

; If a tool was selected before the pause, try to
; restore the spindle speed.
if { state.currentTool >= 0 && state.currentTool < limits.tools}
    if { tools[state.currentTool].spindleRpm > 0 }
        ; Restore spindle speed from before the pause
        ; TODO: What about spindle direction?

        M3.9 S{ tools[state.currentTool].spindleRpm }

; Move to X/Y position above the stored co-ordinates
; This will occur at machine Z=0 as we parked the
; spindle above.
G53 G0 R1 X0 Y0

; Enable coolants if they were enabled before pausing
M9 R1

; Move down to the stored co-ordinates.
G53 G0 R1 X0 Y0 Z0

; Re-assert job G68 if firmware dropped it during pause / tool reload
if { exists(global.nxtJobG68Deg) && global.nxtJobG68Deg != null }
    M98 P"nxt-job-g68-restore.g"

; Run plugin resume hooks, if generated.
if { fileexists("0:/sys/nxt/plugins/nxt-plugin-hooks-resume.g") }
    M98 P"nxt/plugins/nxt-plugin-hooks-resume.g"