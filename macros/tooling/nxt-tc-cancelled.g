; nxt-tc-cancelled.g: FINISH A CANCELLED TOOL CHANGE
;
; Called with nxtToolChangeCancelled set: by tpost.g, or by
; nxt-tc-install-cancelled.g when no tool is selected (tpost.g won't run).
;
; Job running (state.status "processing": the T came from the job file): end the
; job here with M0. RRF ends it on the job's own input and runs stop.g, then the
; T stack finishes as usual. Not M25: RRF pauses at once, inside the T stack, and
; the job's input stops there, so RRF stays "paused" with no job (#43).
;
; Resuming (resume.g's T R1): keep the flag. While resuming, RRF refuses M25 and
; M0, and after resume.g it moves back to the job, so resume.g asks what to do (#44).
;
; Otherwise (console, or a change while the job is paused): clear the flag.
;
; NO PARAMETERS - M98 from tpost.g and nxt-tc-install-cancelled.g only

if { state.status == "resuming" }
    echo "nxt-tc-cancelled: tool change cancelled while resuming"
    M99

set global.nxtToolChangeCancelled = false

if { state.status == "processing" }
    echo "nxt-tc-cancelled: tool change cancelled — stopping the job"
    M0
