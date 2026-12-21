; M81.9.g: DISABLE MACHINE POWER
;
; Operator-confirmed drop of the motor/VFD contactor. Same relay as M80.9
; (#170): RRF's ATX power port when one is set up (M81 here), otherwise gpOut
; nxtRelayID if that port exists (M42 here).
; No thisInput.active guard — power disarm must work from any operator channel.
;
; USAGE: M81.9

var nxtUseAtx = { state.atxPowerPort != null }
var nxtUseGp = false
if { !var.nxtUseAtx && exists(global.nxtRelayID) && global.nxtRelayID != null }
    if { global.nxtRelayID >= 0 }
        if { exists(state.gpOut[global.nxtRelayID]) }
            set var.nxtUseGp = true

if { !var.nxtUseAtx && !var.nxtUseGp }
    echo "nxt: No relay to switch: no ATX power port, and no gpOut at nxtRelayID — cannot disarm."
    M99

var nxtAlreadyOff = true
if { var.nxtUseAtx }
    set var.nxtAlreadyOff = { state.atxPower != true }
else
    set var.nxtAlreadyOff = { state.gpOut[global.nxtRelayID].pwm <= 0 }

if { var.nxtAlreadyOff }
    echo "nxt: Machine power already off."
    M99

var nxtM81Msg = {"<b>CAUTION</b>: Machine Power is <b>on</b>. Deactivate?<br/>Stops <b>ALL</b> movement and spindle."}
M291 P{var.nxtM81Msg} R"nxt: Safety Net" S4 K{"Deactivate", "Cancel"} F0

var nxtM81Choice = input
if { var.nxtM81Choice == 0 }
    if { var.nxtUseAtx }
        M81
    else
        M42 P{global.nxtRelayID} S0
    echo {"nxt: Safety Net - Machine Power Deactivated!<br/>Run <b>M80.9</b> to activate power."}
else
    echo "nxt: Machine power disarm cancelled."
