; G37.g: TOOL LENGTH PROBE
;
; Measures the current tool on the toolsetter and sets its tool length offset (G10 L1), the same
; way tpost does after a tool change (and MillenniumOS G37 did). Use it to re-measure the loaded
; tool without changing it, for example after it has slipped in the collet.
;
; The offset is against the mill length datum (nxtProbeVirtualTsZ, from M5016 and G6511): a tool
; that triggers the setter higher than the datum is longer and gets a negative offset. The touch
; probe isn't measured here: its datum comes from G6511 every time it's loaded.
;
; USAGE: G37

; Make sure this file is not executed by the secondary motion system
if { !inputs[state.thisInput].active }
    M99

if { !global.nxtFeatureToolSetter }
    abort { "G37: Toolsetter feature not enabled" }
if { !exists(global.nxtToolSetterPos) || global.nxtToolSetterPos == null || #global.nxtToolSetterPos < 3 }
    abort { "G37: Toolsetter position not configured (run M5016)" }
if { global.nxtToolSetterID == null }
    abort { "G37: Toolsetter ID not configured" }
if { state.currentTool < 0 }
    abort { "G37: No tool selected" }
if { global.nxtFeatureTouchProbe && state.currentTool == global.nxtProbeToolID }
    abort { "G37: T" ^ state.currentTool ^ " is the touch probe; its datum comes from G6511 when it''s loaded" }
; Re-measuring would change the offset the paused job resumes with
if { state.status == "paused" }
    abort { "G37: Not available while a job is paused" }
while { iterations < #move.axes }
    if { !move.axes[iterations].homed }
        abort { "G37: Home all axes first" }

; Mill length datum, as in tpost: M5016's platen Z, or the toolsetter Z if that was never set
var datumZ = { global.nxtToolSetterPos[2] }
if { exists(global.nxtProbeVirtualTsZ) && global.nxtProbeVirtualTsZ != null }
    set var.datumZ = { global.nxtProbeVirtualTsZ }
if { var.datumZ == null }
    abort { "G37: No mill length datum (run M5016)" }

; The tool keeps its offset until the new one is known, so an abort below leaves it as it was
var l1Before = { tools[state.currentTool].offsets[2] }

; Drain leftover G38, then stop the spindle and go to Z max (G27 also cancels G68)
M98 P"nxt-g38-cancel.g"
G27 Z1

M98 P"nxt-ts-measure.g"
if { global.nxtLastProbeResult == null }
    abort { "G37: Not enough Z travel below the toolsetter" }
var zAct = { global.nxtLastProbeResult }

var newOffset = { 0 - (var.zAct - var.datumZ) }
G10 L1 P{state.currentTool} Z{var.newOffset}
set global.nxtToolCacheIdx = { state.currentTool }
set global.nxtToolCacheZ = { var.zAct }
echo { "G37: T" ^ state.currentTool ^ " triggers the toolsetter at Z" ^ var.zAct ^ " (datum " ^ var.datumZ ^ ")" }
echo { "G37: T" ^ state.currentTool ^ " tool length offset " ^ var.l1Before ^ " -> " ^ var.newOffset ^ " mm" }

; Put back a job's G68 (G27 cancelled it)
if { exists(global.nxtJobG68Deg) && global.nxtJobG68Deg != null }
    M98 P"nxt-job-g68-restore.g"

; Save the tool library (opt-out: nxtAutoPersistTools = false)
if { !exists(global.nxtUserToolsLoadDepth) || global.nxtUserToolsLoadDepth < 1 }
    M98 P"nxt-user-tools-sync.g"
