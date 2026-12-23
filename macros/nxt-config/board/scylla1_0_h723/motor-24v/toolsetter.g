; toolsetter.g — Scylla toolsetter K1 on PE_7 (pinmap E.7). NO type.
; Override with 0:/sys/toolsetter.g.
; Polarity follows global.nxtToolSetterInvert (default true → active-low !).
; Pin and dive as the RRF-Configs Scylla configs. The speeds stay nxt's F200:50
; (RRF-Configs has F800:400) until tool measurement has been checked at those.

var nxtTsInv = true
if { exists(global.nxtToolSetterInvert) }
    set var.nxtTsInv = { global.nxtToolSetterInvert }

if { var.nxtTsInv }
    M558 K1 P8 C"!PE_7" H8 A3 S0.01 T2500 F200:50
else
    M558 K1 P8 C"PE_7" H8 A3 S0.01 T2500 F200:50
