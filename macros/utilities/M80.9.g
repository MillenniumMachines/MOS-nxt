; M80.9.g: ENABLE MACHINE POWER
;
; Operator-confirmed arm of the motor/VFD contactor (#170). The relay is:
;   - RRF's ATX power port when one is set up (state.atxPowerPort), as the
;     RRF-Configs Safety Net estop.g does with M81 C"relayctr": M80 here.
;   - Otherwise gpOut nxtRelayID, as the board pack sets up on a Scylla
;     (M950 P5 C"PD_5"), if that port exists: M42 here.
; nxtRelayID can name a port that doesn't exist (Configuration used to save 5
; on every Scylla), so it only counts when the port is there.
; No thisInput.active guard — power arm must work from any operator channel.
;
; USAGE: M80.9

if { !exists(global.nxtFeatureMachinePower) || !global.nxtFeatureMachinePower }
    echo "nxt: Machine power feature is disabled (Configuration)."
    M99

var nxtUseAtx = { state.atxPowerPort != null }
var nxtUseGp = false
if { !var.nxtUseAtx && exists(global.nxtRelayID) && global.nxtRelayID != null }
    if { global.nxtRelayID >= 0 }
        if { exists(state.gpOut[global.nxtRelayID]) }
            set var.nxtUseGp = true

if { !var.nxtUseAtx && !var.nxtUseGp }
    echo "nxt: No relay to switch: no ATX power port, and no gpOut at nxtRelayID — cannot arm."
    M99

; The E-stop input is a setting (#180): gpIn nxtEstopInput reads nxtEstopPressed while the
; E-stop is pressed, -1 for none. Defaults gpIn 0 and 1, as nxt-estop.g.example; an
; estop.g with M950 J1, as in RRF-Configs, uses gpIn 1.
var nxtEstopIn = 0
if { exists(global.nxtEstopInput) && global.nxtEstopInput != null }
    set var.nxtEstopIn = { global.nxtEstopInput }
var nxtEstopOn = 1
if { exists(global.nxtEstopPressed) && global.nxtEstopPressed != null }
    set var.nxtEstopOn = { global.nxtEstopPressed }
var nxtEstopDown = false
if { var.nxtEstopIn >= 0 }
    if { !exists(sensors.gpIn[var.nxtEstopIn]) }
        echo { "nxt: E-stop input gpIn " ^ var.nxtEstopIn ^ " isn''t set up, so nxt can''t see the E-stop. Set it in Configuration (Machine Power)." }
    else
        set var.nxtEstopDown = { sensors.gpIn[var.nxtEstopIn].value == var.nxtEstopOn }
if { var.nxtEstopDown }
    echo "nxt: Cannot arm — E-stop is pressed."
    M99

var nxtAlreadyOn = false
if { var.nxtUseAtx }
    set var.nxtAlreadyOn = { state.atxPower == true }
else
    set var.nxtAlreadyOn = { state.gpOut[global.nxtRelayID].pwm > 0 }

if { var.nxtAlreadyOn }
    echo "nxt: Machine power already on."
    M99

var nxtM80Msg = {"<b>CAUTION</b>: Machine Power is <b>off</b>. Activate?<br/>Confirm the machine is safe first."}
M291 P{var.nxtM80Msg} R"nxt: Safety Net" S4 K{"Activate", "Cancel"} F0

var nxtM80Choice = input
echo {"nxt: Safety Net choice=" ^ var.nxtM80Choice}
if { var.nxtM80Choice == 0 }
    if { var.nxtUseAtx }
        M80
    else
        M42 P{global.nxtRelayID} S1
    echo {"nxt: Safety Net - Machine Power Activated!<br/>Run <b>M81.9</b> to deactivate power."}
else
    echo "nxt: Machine power arm cancelled."
