; nxt-power-boot.g - MACHINE POWER STARTS OFF (#188)
;
; TeamGloomy (STM32) builds keep their own ATX power state, which starts as on. The Safety Net's
; M81 C"relayctr" in estop.g sets up the relay's pin, off, but doesn't change that state. So
; state.atxPower said the power was on when it wasn't, M80.9 answered "already on", and Status
; greyed out Activate. A plain M81 sets both to off.
;
; Duet boards report the pin itself, so they're left alone. Only with Machine Power on: nxt
; then asks for the power after every start.
;
; Called from nxt.g on its first run after a start, and by Configuration when Machine Power is
; turned on. It only ever turns power off.

if { !exists(global.nxtFeatureMachinePower) || !global.nxtFeatureMachinePower }
    M99
if { state.atxPowerPort == null || state.atxPower != true }
    M99

var nxtFw = { boards[0].firmwareName }
var nxtStm = { var.nxtFw == "RepRapFirmware for STM32H7 based Boards" || var.nxtFw == "RepRapFirmware for STM32F4 based Boards" }
if { !var.nxtStm }
    M99

M81
echo "nxt: machine power is off. Turn it on with Activate on the Status tab, or M80.9."
