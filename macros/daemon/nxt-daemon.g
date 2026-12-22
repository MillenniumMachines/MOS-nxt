; nxt-daemon.g
; nxt plugin host hook called by system/daemon.g

; nxtDaemonHooks bits: 1=plugin-init, 2=plugin-daemon, 4=tools-reload
var nxtHookInit = false
var nxtHookDaemon = false
var nxtHookTools = false
if { exists(global.nxtDaemonHooks) }
    set var.nxtHookInit = { mod(global.nxtDaemonHooks, 2) == 1 }
    set var.nxtHookDaemon = { mod(floor(global.nxtDaemonHooks / 2), 2) == 1 }
    set var.nxtHookTools = { mod(floor(global.nxtDaemonHooks / 4), 2) == 1 }

; Discover and initialize plugins once (boot usually already set nxtPluginsInited).
if { var.nxtHookInit }
    if { !exists(global.nxtPluginsInited) || !global.nxtPluginsInited }
        M98 P"nxt/plugins/nxt-plugin-init-dispatch.g"
        if { !exists(global.nxtPluginsInited) }
            global nxtPluginsInited = true
        else
            set global.nxtPluginsInited = true

; Run periodic daemon entrypoints for loaded plugins.
if { var.nxtHookDaemon }
    M98 P"nxt/plugins/nxt-plugin-daemon-dispatch.g"

; ArborCTL polling when this build's dispatcher has no hook for it (#27; see nxt.g).
; Only without nxtPluginLoaded_arborctl, so it never polls twice, and only once
; ArborCTL has loaded: its daemon reads ArborCTL's globals, and an error there
; would stop this daemon.
if { !exists(global.nxtPluginLoaded_arborctl) && exists(global.arborctlLdd) && global.arborctlLdd }
    if { fileexists("0:/sys/plugins/arborctl/arborctl-daemon-hook.g") }
        M98 P"plugins/arborctl/arborctl-daemon-hook.g"

; Count the passes, after ArborCTL's poll: M3.9 / M4.9 / M5.9 only trust a VFD reading
; from 3 passes after their command, as the pass under way may have read it before (#182).
if { exists(global.nxtDaemonPasses) }
    set global.nxtDaemonPasses = { global.nxtDaemonPasses + 1 }

; Optional: reload persisted tool definitions when 0:/sys/nxt-user-tools.reload.requested exists
if { var.nxtHookTools }
    M98 P"nxt/nxt-user-tools-reload-daemon.g"

; Coolant pulse phase advance (mist / flood)
if { exists(global.nxtCoolantPulseActive) && global.nxtCoolantPulseActive }
    M98 P"nxt-coolant-pulse-daemon.g"

; Enclosure fans: switch off once the run-on after M9 has passed
if { exists(global.nxtExtractOffAt) && global.nxtExtractOffAt > 0 }
    M98 P"nxt-coolant-fans.g" D1

; Variable Spindle Speed Control (M7000 / M7001)
if { exists(global.nxtVSEnabled) && global.nxtVSEnabled }
    M98 P"nxt-run-vssc.g"

; RGB status LED renderer
if { global.nxtFeatureRgbLight }
    M98 P"nxt/nxt-run-rgb.g"

; Maintenance counters (axis travel + tool life)
if { exists(global.nxtFeatMaint) && global.nxtFeatMaint }
    M98 P"nxt/nxt-run-maintenance.g"
