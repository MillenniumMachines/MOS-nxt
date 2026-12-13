; nxt-coolant-fans.g: ENCLOSURE FANS (MIST EXTRACTION, FRESH-AIR INTAKE)
;
; The extraction fan (nxtExtractFanID) and an optional intake fan (nxtIntakeFanID)
; run while mist (M7) or flood (M8) is requested, steady even when the coolant
; pulses. Air blast alone (M7.1) does not start them. Each fan runs at its power
; setting in percent (nxtExtractFanPower, nxtIntakeFanPower; default 100).
;
; Coolant on:  fans on. If they were off, wait nxtExtractLeadSec before the
;              coolant starts.
; Coolant off: fans run on for nxtExtractRunOnSec, so the enclosure clears, then
;              nxt-daemon.g switches them off. Repeated M9s keep the first deadline.
;
; Called with motion stopped (M7, M8 and M9 run M400 first):
;   nxt-coolant-pulse-arm.g   before the coolant outputs switch on
;   nxt-coolant-pulse-stop.g  after they switch off
;   nxt-daemon.g with D1      while a run-on counts down
;
; Configuration declares these globals only when an extraction fan is set, so
; check exists() before reading any of them.

var extract = null
if { exists(global.nxtExtractFanID) && global.nxtExtractFanID != null }
    set var.extract = { global.nxtExtractFanID }

if { var.extract == null }
    if { exists(global.nxtExtractOffAt) }
        set global.nxtExtractOffAt = 0
    M99

; Never drive the motor / VFD relay, or a port that does not exist.
var relay = -1
if { exists(global.nxtRelayID) && global.nxtRelayID != null }
    set var.relay = { global.nxtRelayID }

if { var.extract == var.relay || var.extract < 0 || var.extract >= #state.gpOut }
    echo { "nxt: Extraction fan output " ^ var.extract ^ " is not a usable gpOut port." }
    M99
if { state.gpOut[var.extract] == null }
    echo { "nxt: Extraction fan output " ^ var.extract ^ " is not a usable gpOut port." }
    M99

var intake = null
if { exists(global.nxtIntakeFanID) && global.nxtIntakeFanID != null }
    set var.intake = { global.nxtIntakeFanID }

if { var.intake != null }
    var bad = { var.intake == var.relay || var.intake == var.extract || var.intake < 0 }
    if { !var.bad }
        set var.bad = { var.intake >= #state.gpOut || state.gpOut[var.intake] == null }
    if { var.bad }
        echo { "nxt: Intake fan output " ^ var.intake ^ " is not a usable gpOut port." }
        set var.intake = null

; Power: percent of full PWM, clamped to 0-100.
var extractPwm = 1
if { exists(global.nxtExtractFanPower) && global.nxtExtractFanPower != null }
    set var.extractPwm = { max(0, min(100, global.nxtExtractFanPower)) / 100 }

var intakePwm = 1
if { exists(global.nxtIntakeFanPower) && global.nxtIntakeFanPower != null }
    set var.intakePwm = { max(0, min(100, global.nxtIntakeFanPower)) / 100 }

; Run-on deadline (state.upTime seconds, 0 = none). nxt-user-vars.g declares it;
; this covers fans assigned in Configuration before the first Save or reboot.
if { !exists(global.nxtExtractOffAt) }
    global nxtExtractOffAt = 0

var wasOn = { state.gpOut[var.extract].pwm > 0 }
if { var.intake != null && !var.wasOn }
    set var.wasOn = { state.gpOut[var.intake].pwm > 0 }

var coolantOn = { global.nxtCoolantMistRequested || global.nxtCoolantFloodRequested }

if { var.coolantOn }
    set global.nxtExtractOffAt = 0
    M42 P{var.extract} S{var.extractPwm}
    if { var.intake != null }
        M42 P{var.intake} S{var.intakePwm}

    ; Let the fans get going before the coolant starts (not from the daemon)
    var lead = 0
    if { exists(global.nxtExtractLeadSec) && global.nxtExtractLeadSec != null }
        set var.lead = { global.nxtExtractLeadSec }
    if { !var.wasOn && !exists(param.D) && var.lead > 0 }
        G4 S{var.lead}
    M99

if { !var.wasOn }
    set global.nxtExtractOffAt = 0
    M99

if { exists(param.D) }
    ; From the daemon: act only on a pending run-on that has expired
    if { global.nxtExtractOffAt == 0 || state.upTime < global.nxtExtractOffAt }
        M99
else
    ; From M9: start the run-on, unless one is already counting down
    var runOn = 30
    if { exists(global.nxtExtractRunOnSec) && global.nxtExtractRunOnSec != null }
        set var.runOn = { global.nxtExtractRunOnSec }
    if { var.runOn > 0 }
        if { global.nxtExtractOffAt == 0 }
            set global.nxtExtractOffAt = { state.upTime + var.runOn }
        M99

; Coolant may have come back on while the daemon was getting here
if { global.nxtCoolantMistRequested || global.nxtCoolantFloodRequested }
    M99

set global.nxtExtractOffAt = 0
M42 P{var.extract} S0
if { var.intake != null }
    M42 P{var.intake} S0
