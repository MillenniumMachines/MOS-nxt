; nxt-probe-virtual-sync.g — Rewrite 0:/sys/nxt-probe-virtual.g from the live probe virtual
; and toolsetter datum (nxtDeltaMachine, nxtToolSetterPos, nxtTouchProbeRefPos).
; Run by M5016, G6511 and the UI's geometry Save. nxt.g M98-loads this file after
; nxt-user-vars.g (both times it loads that), so M5016's datum survives a restart without a
; Configuration Save. Null virtual writes `set … = null` so a stale user-vars line cannot win.

if { !inputs[state.thisInput].active }
    M99

var PV = "0:/sys/nxt-probe-virtual.g"

echo >{var.PV} {"; nxt probe virtual and toolsetter datum (M5016 / G6511)"}
echo >>{var.PV} {"; Maintained by nxt-probe-virtual-sync.g after M5016 / G6511 / geometry Save."}
echo >>{var.PV} {"; Boot: nxt.g M98-loads this file after nxt-user-vars.g."}
echo >>{var.PV} {""}

var nxtHaveV = false
if { exists(global.nxtProbeVirtualTsZ) }
    if { global.nxtProbeVirtualTsZ != null }
        set var.nxtHaveV = true
if { var.nxtHaveV }
    echo >>{var.PV} {"set global.nxtProbeVirtualTsZ = " ^ global.nxtProbeVirtualTsZ}
    echo "nxt-probe-virtual-sync: wrote Z=" ^ global.nxtProbeVirtualTsZ
else
    echo >>{var.PV} {"set global.nxtProbeVirtualTsZ = null"}
    echo "nxt-probe-virtual-sync: wrote set virtual = null"

; The toolsetter datum, when set (an unset one leaves nxt-user-vars.g's value alone).
if { exists(global.nxtDeltaMachine) && global.nxtDeltaMachine != null }
    echo >>{var.PV} {"set global.nxtDeltaMachine = " ^ global.nxtDeltaMachine}
if { exists(global.nxtToolSetterPos) && global.nxtToolSetterPos != null }
    var tsp = { global.nxtToolSetterPos }
    var tspLine = { "set global.nxtToolSetterPos = {" ^ var.tsp[0] ^ ", " ^ var.tsp[1] ^ ", " ^ var.tsp[2] ^ "}" }
    echo >>{var.PV} {var.tspLine}
if { exists(global.nxtTouchProbeRefPos) && global.nxtTouchProbeRefPos != null }
    var rp = { global.nxtTouchProbeRefPos }
    var rpLine = { "set global.nxtTouchProbeRefPos = {" ^ var.rp[0] ^ ", " ^ var.rp[1] ^ ", " ^ var.rp[2] ^ "}" }
    echo >>{var.PV} {var.rpLine}
