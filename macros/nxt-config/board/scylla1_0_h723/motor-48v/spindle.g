; spindle.g - Configure VFD control

; Set minimum and maximum spindle RPM.
; Minimum is achieved at 0% pulse width, Maximum is at 100% pulse width.
; Enable + direction (RRF default type). For a VFD with separate FOR / REV run inputs, set
; Configuration → Spindle → VFD run inputs; nxt.g then sends M950 R0 T1 after this pack.

M950 R0 C"spindlepwm+spindleen+spindledir" L0:24000 Q100
