; axis-a.g — Scylla v1.0 fourth axis (physical drive 3)
;
; Loaded from motor-*/entry.g when global.nxtFeatureFourthAxis is true (boolean).
; Pins: amin=PD_15 (D.15), amax=PD_13 (D.13). Driver 3 is the 4th TMC5160.
;
; Steps/mm, soft limits, and speeds: prefer MosFourthAxis
; (rotary-plugin-config.g via plugin init; mapping skipped if A already exists).
; Calibrate with M4806. Do not M98 rotary-plugin-config.g from config.g.

; Direction for physical drive 3
M569 P3 S1

; Map logical A → drive 3, rotary mode (degrees)
M584 A3 R1

; Microstepping (no interpolation) — match XYZ board pack
M350 A32 I0

; Current / standstill — spit-roast Nema23 @ 48 V defaults (tune as needed).
; 3500 mA (peak) is 88% of the 4.0 A rating of the Spit Roast beta's motor
; (StepperOnline 23HS32-4004S, 2.4 Nm), as the Millennium-Rotary plugin config.
M906 A3500 I100
M917 A90

; Homing endstop: amax header as A1 (no invert — Scylla endstops are active high by default).
; Use P"!amax" / P"!amin" only if your switch is active-low; P"amin" if on the min header.
M574 A1 S1 P"amax"

echo "[nxt] board Scylla: A axis mapped (drive 3, endstop amax)"
