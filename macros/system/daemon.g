; daemon.g - Run daemon tasks
;
; Leave the loop while the board is halted (after M112, e.g. from an E-stop trigger
; macro). RRF then refuses every G/M code in it, so the loop would flood the board
; with "Machine is halted" errors and DWC couldn't connect to reset it (#116).
; When daemon.g ends RRF runs it again 10 s later, halted or not, so a halted board
; only checks this condition every 10 s. M999 restarts the board and the loop.

while { state.status != "halted" && exists(global.nxtDaemonEnabled) && global.nxtDaemonEnabled }
    G4 P{global.nxtDaemonInterval} ; Minimum interval between daemon runs

    ; ArborCTL spindle polling runs via nxt-plugin-daemon-dispatch.g when the
    ; ArborCTL ZIP is installed (data.nxt entrypoint arborctl-daemon-hook.g), or via
    ; nxt-daemon.g's fallback when this build has no hook for it (#27).
    ; Do not call arborctl-daemon.g here — that would double-poll.

    if { fileexists("0:/sys/nxt/nxt-daemon.g") }
        M98 P"nxt/nxt-daemon.g" ; nxt specific daemon tasks (includes catalog plugins)

    if { fileexists("0:/sys/user-daemon.g") }
        M98 P"user-daemon.g"
