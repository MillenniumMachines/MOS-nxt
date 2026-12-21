; motors.g — Milo v1.5 motor currents (after board drives.g). Standstill and
; idle as the RRF-Configs LDO kit Scylla configs.

; Motor currents (mA). 2800 = the 2.8 A NEMA 23 motors in the v1.5 BOM and the
; LDO kit (LDO-57STH56-2804AC); RRF's M906 value is the peak (not RMS) current.
; I30 = RRF's default idle current, 30% of these after the M84 timeout (the
; board pack sets I100). RRF has one idle setting for all axes, so it applies
; to an A axis too.
M906 X2800 Y2800 Z2800 I30

; Standstill current (percent of M906) while the motors aren't moving
M917 X10 Y10 Z10

; Idle timeout (seconds) before the current drops to the I value above
M84 S30
