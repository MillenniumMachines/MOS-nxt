; gpio.g — Scylla named outputs (aux0, aux1, aux2, coolant, mist, relay)
;
; Preferred gpOut indices when pin is NOT a fan:
;   aux0=P0 aux1=P1 aux2=P2 coolant=P3 mist=P4 relay=P5 (PD_5)
; Motor/VFD relay is gpOut P5 — not a fan, not RRF ATX.
; Aux0–2 are 24V rails (independent of motor pack voltage).
; Pins listed in global.nxtBoardFanPins are created as M950 F (not P), and
; start at 50% (M106 S0.5), as the RRF-Configs cabinet fan.
; Default when null/missing: always "aux1" (PA_5 — UEB wiring / build manual).
; Explicit none: "" or "none". Persist form: CSV string ("aux0" / "mist,aux1").
; Legacy single-pin vectors { "aux0" } still recognized. No array indexing.
; Local vars mist/coolant/aux* mean "create this alias as M950 F".

; --- Normalize missing/null → default aux1 (CSV string) ---
if { !exists(global.nxtBoardFanPins) }
    global nxtBoardFanPins = "aux1"
elif { global.nxtBoardFanPins == null }
    set global.nxtBoardFanPins = "aux1"

; --- Fan membership (CSV / scalar / legacy single-element vectors only) ---
var mist = false
var coolant = false
var aux0 = false
var aux1 = false
var aux2 = false
var none = false
var hay = ""
var fp = ""

if { exists(global.nxtBoardFanPins) && global.nxtBoardFanPins != null }
    if { global.nxtBoardFanPins == "" || global.nxtBoardFanPins == "none" }
        set var.none = true
    elif { global.nxtBoardFanPins == { "none" } }
        set var.none = true

if { !var.none }
    if { exists(global.nxtBoardFanPins) && global.nxtBoardFanPins != null }
        set var.fp = ""
        ; Scalar / CSV string (Configuration Save)
        if { global.nxtBoardFanPins == "mist" }
            set var.fp = "mist"
        elif { global.nxtBoardFanPins == "coolant" }
            set var.fp = "coolant"
        elif { global.nxtBoardFanPins == "aux0" }
            set var.fp = "aux0"
        elif { global.nxtBoardFanPins == "aux1" }
            set var.fp = "aux1"
        elif { global.nxtBoardFanPins == "aux2" }
            set var.fp = "aux2"
        elif { global.nxtBoardFanPins == { "mist" } }
            set var.fp = "mist"
        elif { global.nxtBoardFanPins == { "coolant" } }
            set var.fp = "coolant"
        elif { global.nxtBoardFanPins == { "aux0" } }
            set var.fp = "aux0"
        elif { global.nxtBoardFanPins == { "aux1" } }
            set var.fp = "aux1"
        elif { global.nxtBoardFanPins == { "aux2" } }
            set var.fp = "aux2"
        else
            ; Multi-pin CSV or odd OM types — force string (RRF: "" ^ x)
            set var.fp = { "" ^ global.nxtBoardFanPins }

        if { var.fp == "" || var.fp == "none" }
            set var.none = true
        else
            set var.hay = "," ^ var.fp ^ ","

if { !var.none && var.hay != "" }
    if { find(var.hay, ",mist,") >= 0 }
        set var.mist = true
    if { find(var.hay, ",coolant,") >= 0 }
        set var.coolant = true
    if { find(var.hay, ",aux0,") >= 0 }
        set var.aux0 = true
    if { find(var.hay, ",aux1,") >= 0 }
        set var.aux1 = true
    if { find(var.hay, ",aux2,") >= 0 }
        set var.aux2 = true

; Sequential fan indices as fans are created
var nextFan = 0

; aux0 — PA_4 / aux0 (24V)
if { var.aux0 }
    M950 F{var.nextFan} C"PA_4" Q500
    M106 P{var.nextFan} S0.5 H-1
    set var.nextFan = { var.nextFan + 1 }
else
    M950 P0 C"aux0"

; aux1 — PA_5 / aux1 (24V)
if { var.aux1 }
    M950 F{var.nextFan} C"PA_5" Q500
    M106 P{var.nextFan} S0.5 H-1
    set var.nextFan = { var.nextFan + 1 }
else
    M950 P1 C"aux1"

; aux2 — PA_6 / aux2 (24V)
if { var.aux2 }
    M950 F{var.nextFan} C"PA_6" Q500
    M106 P{var.nextFan} S0.5 H-1
    set var.nextFan = { var.nextFan + 1 }
else
    M950 P2 C"aux2"

; coolant — PC_4 / coolant
if { var.coolant }
    M950 F{var.nextFan} C"PC_4" Q500
    M106 P{var.nextFan} S0.5 H-1
    set var.nextFan = { var.nextFan + 1 }
else
    M950 P3 C"coolant"

; mist — PA_7 / mist
if { var.mist }
    M950 F{var.nextFan} C"PA_7" Q500
    M106 P{var.nextFan} S0.5 H-1
    set var.nextFan = { var.nextFan + 1 }
else
    M950 P4 C"mist"

; Motor / VFD relay — PD_5 (aliases relay, relayctr). Not a fan.
; Not when estop.g (run before this file) has set the relay up as RRF's ATX
; power port, as the RRF-Configs Safety Net does (M81 C"relayctr"): the pin is
; taken then, and M80.9 / M81.9 switch it with M80 / M81 (#170).
if { state.atxPowerPort == null }
    M950 P5 C"PD_5"
