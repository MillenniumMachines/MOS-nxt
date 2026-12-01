; nxt-tc-install-cancelled.g: END A TOOL CHANGE WHOSE INSTALL WAS CANCELLED
;
; Called by tpre.g when the operator cancels the install, or it soft-fails, after
; setting nxtToolChangeCancelled. The old tool is already out (tfree.g confirmed
; its removal), or there was none, so the change must not end on the new tool (#77).
;
; Outside a job: T-1 P0 makes RRF end this tool change with no tool selected. RRF
; 3.7.0 sets the change's target before anything else, and no tool is current
; while tpre runs, so this starts no second change and runs no macros. tpost.g
; then doesn't run, so clear the cancel state here.
;
; In a job: leave the target alone. tpost.g requests M25 and pause.g stops the
; job after the T stack, as before (what happens after that is #43).
;
; Never abort: abort leaves RRF stuck in Changing Tool.
;
; NO PARAMETERS - M98 from tpre.g only

var nxtInJob = false
if { exists(job.file.fileName) && job.file.fileName != null }
    if { job.file.fileName != "" }
        set var.nxtInJob = true
if { var.nxtInJob }
    set global.nxtToolChangeState = 3
    M99

T-1 P0
set global.nxtToolChangeState = null
set global.nxtToolChangeCancelled = false
echo "tpre.g: install cancelled — no tool selected"
