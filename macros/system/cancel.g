; Call M9 for Coolant Control
M9

; Turn variable spindle speed off: the posts send M7001 only at the end of the program (#149)
M7001

; Raise Z, then stop the spindle. pause.g has normally done both, but RRF can cancel a job
; without running it: from a feed hold, after M226 P0, or with an axis not homed. RRF doesn't
; stop the spindle on a cancel, and doesn't run stop.g when there is a cancel.g (#204).
G27 Z1

; End of job (cancel): drop workplace G68 so the next setup does not inherit it
M98 P"nxt-job-g68-clear.g"

; Run plugin cancel hooks, if generated.
if { fileexists("0:/sys/nxt/plugins/nxt-plugin-hooks-cancel.g") }
    M98 P"nxt/plugins/nxt-plugin-hooks-cancel.g"
