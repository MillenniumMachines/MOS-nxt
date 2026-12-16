# Fusion `.tools` → nxt `M4000`

Small Python 3 utility that reads an Autodesk Fusion 360 exported tool library (`.tools` = ZIP containing `tools.json`) and writes **`M4000`** lines compatible with nxt `M4000.g` / `nxt-user-tools.g` (RepRapFirmware).

## Requirements

- Python 3.10+ (stdlib only: no pip installs).

## Usage

Run from this directory so Python resolves the package:

```bash
cd helpers/fusion-tools-m4000

python3 -m fusion_tools_m4000 "/path/to/MyLibrary.tools"

# Default output file (cwd): tool_load.g
# Useful on Duet: upload then M98 P"tool_load.g" (path depends on your layout).

python3 -m fusion_tools_m4000 "/path/to/MyLibrary.tools" -o /tmp/out.g

python3 -m fusion_tools_m4000 "/path/to/MyLibrary.tools" --output -   # stdout

python3 -m fusion_tools_m4000 "/path/to/MyLibrary.tools" \
  --wrap-load-depth \
  --enrich-description
```

Flute count **`F`** and flute length **`L`** are written on each `M4000` line whenever Fusion’s `geometry.NOF` / `geometry.LCF` are defined (no separate flag).

### Flags

| Flag | Meaning |
|------|---------|
| `-o` / `--output` | Output path; default **`tool_load.g`**. Use **`--output -`** for stdout. |
| `--wrap-load-depth` | Wrap with nxt `nxtUserToolsLoadDepth` block (matches DWC persistence behaviour). |
| `--enrich-description` | Append **`CR=…`** inside `S"…"` when `geometry.RE` exists. **`F`** / **`L`** are emitted as numeric M4000 parameters from `geometry.NOF` / `geometry.LCF` when defined; omit each if missing. |
| `--bull-nose-radius corner` \| `diameter` | **corner**: use `geometry.RE` when &gt; 0 else `DC/2`; **diameter**: always `DC/2`. |
| `--hand-load-all` | Emit **`C0`** on every tool (hand-load / no ATC). |
| `--mark-atc-capable` | Emit **`C1`** on every tool (ATC-capable). |

### Radius mapping

- Most types (**flat**, **ball**, **drill**, **chamfer**, **probe**, etc.): **`R = geometry.DC / 2`**.
- **Bull nose end mill**: default **`R = geometry.RE`** when positive; otherwise **`DC/2`**.

Fusion exports do **not** include nxt probe deflection **`X`/`Y`**; add those manually to probe lines if needed (see [`M4000` in GCODE.md](../../GCODE.md#m4000-define-tool)). The touch-probe slot (`nxtProbeToolID`) also needs **`K1`** on its line.

### Not emitted

- **`G10 L1`** tool offsets — machine/setup specific (DWC “Save to board” derives those from the live object model).

## Tests

```bash
cd helpers/fusion-tools-m4000
python3 -m unittest discover -v tests
```

The golden test needs a Fusion tool library that isn't in this repository; without it, the test is skipped.
