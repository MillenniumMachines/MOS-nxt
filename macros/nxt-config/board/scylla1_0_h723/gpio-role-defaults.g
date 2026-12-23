; gpio-role-defaults.g — assign nxt*ID role globals for Scylla preferred J indices
; Only fills missing/null roles. Skips pins that were created as fans (nxtBoardFanPins).
; Preferred: aux0=0 aux1=1 aux2=2 coolant=3 mist=4 relay=5
; UI maps: Aux0→nxtAux1ID, Aux1→nxtAux2ID, Aux2→nxtAux3ID
; Aux0–2 are 24V rails; default tool fan is aux1 (any motor voltage).
; Motor/VFD relay is gpOut P5 (PD_5) — nxtRelayID when still null, unless the
; relay is RRF's ATX power port (estop.g).
;
; Fan membership must match gpio.g (CSV / scalar / legacy single-pin vectors; no []).
; Local vars mist/coolant/aux* mean "created as M950 F" for that alias.
;
; Aux roles are labels only (no macro switches them). An Aux role is not refilled
; when a working role (air, mist, flood, extraction or intake fan) already uses its
; gpOut, so a pin freed for that role in Configuration stays free after a reboot.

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

; gpOut indices held by working roles, as ",3,4," for find()
var taken = ","
if { exists(global.nxtCoolantAirID) && global.nxtCoolantAirID != null }
    set var.taken = { var.taken ^ global.nxtCoolantAirID ^ "," }
if { exists(global.nxtCoolantMistID) && global.nxtCoolantMistID != null }
    set var.taken = { var.taken ^ global.nxtCoolantMistID ^ "," }
if { exists(global.nxtCoolantFloodID) && global.nxtCoolantFloodID != null }
    set var.taken = { var.taken ^ global.nxtCoolantFloodID ^ "," }
if { exists(global.nxtExtractFanID) && global.nxtExtractFanID != null }
    set var.taken = { var.taken ^ global.nxtExtractFanID ^ "," }
if { exists(global.nxtIntakeFanID) && global.nxtIntakeFanID != null }
    set var.taken = { var.taken ^ global.nxtIntakeFanID ^ "," }

if { !var.aux0 && find(var.taken, ",0,") < 0 }
    if { !exists(global.nxtAux1ID) }
        global nxtAux1ID = 0
    elif { global.nxtAux1ID == null }
        set global.nxtAux1ID = 0

if { !var.aux1 && find(var.taken, ",1,") < 0 }
    if { !exists(global.nxtAux2ID) }
        global nxtAux2ID = 1
    elif { global.nxtAux2ID == null }
        set global.nxtAux2ID = 1

if { !var.aux2 && find(var.taken, ",2,") < 0 }
    if { !exists(global.nxtAux3ID) }
        global nxtAux3ID = 2
    elif { global.nxtAux3ID == null }
        set global.nxtAux3ID = 2

if { !var.coolant }
    if { !exists(global.nxtCoolantFloodID) }
        global nxtCoolantFloodID = 3
    elif { global.nxtCoolantFloodID == null }
        set global.nxtCoolantFloodID = 3

if { !var.mist }
    if { !exists(global.nxtCoolantMistID) }
        global nxtCoolantMistID = 4
    elif { global.nxtCoolantMistID == null }
        set global.nxtCoolantMistID = 4

; Not with an ATX relay (estop.g, RRF-Configs Safety Net): gpio.g made no P5 then.
if { state.atxPowerPort == null }
    if { !exists(global.nxtRelayID) }
        global nxtRelayID = 5
    elif { global.nxtRelayID == null }
        set global.nxtRelayID = 5
