#!/usr/bin/env bash
# The release attaches one zip per CAM program (#166). Stage the post-processors into a temp
# folder and check each zip holds exactly the files a user needs for that program, with the
# version filled in, and that release.yml attaches the zips rather than loose files.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="v0.0.0-check"
TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT

NXT_PP_MANIFEST="${TMP}/staging.env" bash "${ROOT}/dist/stage-post-processors.sh" "${VERSION}" "${TMP}/out" >/dev/null

python3 - "${ROOT}" "${TMP}/out" "${VERSION}" <<'PY'
import os, re, sys, zipfile
root, out, version = sys.argv[1:]
failures = []

def entries(name):
    path = os.path.join(out, name)
    if not os.path.isfile(path):
        failures.append(f"{name} was not built")
        return {}
    with zipfile.ZipFile(path) as z:
        return {n: z.read(n) for n in z.namelist()}

def expect(name, wanted):
    got = entries(name)
    if not got:
        return
    if set(got) != set(wanted):
        failures.append(f"{name}: has {sorted(got)}, expected {sorted(wanted)}")
    for n, data in got.items():
        if b"%%NXT_VERSION%%" in data:
            failures.append(f"{name}: {n} still has the %%NXT_VERSION%% placeholder")

fcms = sorted(f for f in os.listdir(os.path.join(root, "post-processors/freecad/machines")) if f.endswith(".fcm"))
mchs = sorted(f for f in os.listdir(os.path.join(root, "post-processors/fusion-360")) if f.endswith(".mch"))
expect(f"nxt-{version}-freecad-post.zip",
       ["nxt_machine_post.py", f"nxt-{version}_post.py"] + [f"machines/{f}" for f in fcms])
expect(f"nxt-{version}-fusion-post.zip", [f"nxt-{version}-f360.cps"] + mchs)

# release.yml attaches the nxt zip and the two CAM zips, and nothing loose
wf = open(os.path.join(root, ".github/workflows/release.yml")).read()
m = re.search(r"^\s*files: \|\n((?:\s+\S.*\n?)+)", wf, re.M)
files = [l.strip() for l in m.group(1).splitlines()] if m else []
want = ["${{ env.NXT_RELEASE_ZIP }}", "${{ env.NXT_PP_FREECAD_ZIP }}", "${{ env.NXT_PP_FUSION_ZIP }}"]
if files != want:
    failures.append(f"release.yml attaches {files}, expected {want}")

if failures:
    print("check-cam-zips: FAILED", file=sys.stderr)
    for f in failures:
        print("  " + f, file=sys.stderr)
    sys.exit(1)
print(f"check-cam-zips: OK ({len(fcms)} FreeCAD machine files, {len(mchs)} Fusion)")
PY
