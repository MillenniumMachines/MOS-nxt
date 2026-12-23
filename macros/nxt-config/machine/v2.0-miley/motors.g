; motors.g — V2.0 Miley motor currents (after board drives.g), as the
; RRF-Configs V2.0 Scylla configs

; Motor currents (mA). 2800 = the 2.8 A NEMA 23 motors in the V2 BOM (56 mm on
; X, longer ones on Y and Z); LDO's kit has 3.0 A motors on Y and Z, so this
; suits both. RRF's M906 value is the peak (not RMS) current.
; I100 = no idle-current drop: RRF's default (30% after the M84 timeout) lets
; the Z axis droop.
M906 X2800 Y2800 Z2800 I100

; Standstill current (percent of M906) while the motors aren't moving.
; Z holds the spindle against gravity; XY can sit lower.
M917 X10 Y10 Z50

; Idle timeout (seconds). With I100 above, the current stays as it is.
M84 S30
