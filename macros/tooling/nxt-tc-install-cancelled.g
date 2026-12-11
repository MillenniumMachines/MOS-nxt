; nxt-tc-install-cancelled.g: END A TOOL CHANGE WHOSE INSTALL WAS CANCELLED
;
; Called by tpre.g when the operator cancels the install, or it soft-fails, after
; setting nxtToolChangeCancelled. The old tool is already out (tfree.g confirmed
; its removal), or there was none, so the change must not end on the new tool (#77).
;
; T-1 P0 makes RRF end this tool change with no tool selected, in a job too. RRF
; 3.7.0 sets the change's target before anything else, and no tool is current
; while tpre runs, so this starts no second change and runs no macros. tpost.g
; then doesn't run, so nxt-tc-cancelled.g finishes the cancel here: it stops a
; running job, leaves a resume to resume.g, or clears the flag.
;
; Never abort: since RRF 3.7.1 abort ends the tool change before this cleanup runs.
;
; NO PARAMETERS - M98 from tpre.g only

T-1 P0
set global.nxtToolChangeState = null
echo "tpre.g: install cancelled — no tool selected"
M98 P"nxt-tc-cancelled.g"
