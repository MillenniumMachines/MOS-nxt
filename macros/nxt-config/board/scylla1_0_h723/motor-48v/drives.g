; drives.g - Configures motor driver settings
; XYZ M569 directions: machine/<profile>/drives-dir.g (after board pack)

; Set non-standard sense resistors for the Scylla's integrated TMC2160 drivers
M569.9 P0.0 R0.05
M569.9 P0.1 R0.05
M569.9 P0.2 R0.05
M569.9 P0.3 R0.05

; Set drive mappings to relevant axes (A / drive 3: see axis-a.g when
; global.nxtFeatureFourthAxis — keeps XYZ-only machines from getting a phantom A)
M584 X0 Y1 Z2

; Configure microstepping, no interpolation.
; This is about as high as we can go without losing
; significant amounts of torque.
; This puts our positional accuracy around the 0.02-0.04mm range.
M350 X32 Y32 Z32 I0

; Milo lead-screws are 8mm pitch, with 1.8 degree motors or 200 steps per revolution
; Z axis is geared 2-1 for v1.5

; Steps/mm: machine/<profile>/steps.g

; Set motor currents (mA). 2800 = the 2.8 A NEMA 23 motors of the Milo BOMs and
; LDO kits; RRF's M906 value is the peak (not RMS) current.
; I100 = no idle-current drop (M84 S0 is invalid on RRF 3.5.1+; default I30
; after timeout lets mill Z droop).
; Default for platforms without their own motors.g (v1.6, custom): the v1.5,
; v2.0-milo and v2.0-miley machine packs set their motor currents, standstill
; and idle after this, in machine/<profile>/motors.g.
M906 X2800 Y2800 Z2800 I100

; Set standstill current (percent of M906). Z holds against gravity on a mill;
; XY can sit lower. A is set in axis-a.g (M917 A90) when fourth axis is on.
M917 X10 Y10 Z50
