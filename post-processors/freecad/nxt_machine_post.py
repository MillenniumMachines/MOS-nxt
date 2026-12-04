# -*- coding: utf-8 -*-
# nxt Postprocessor for FreeCAD -- machine-based post flow.
#
# Copyright (C)2022-2024 Millennium Machines
#
# This is a port of nxt_post.py (now nxt_legacy_post.py) onto the FreeCAD CAM
# machine-post API introduced in the 1.2/26.x CAM rework. It tracks the
# MillenniumOS machine post (millennium_os_machine_post.py) so the two stay
# diffable; the single nxt-specific divergence is called out inline below.
#
# Targets the nxt v0.7.0 line. VSSC (M7000/M7001) and rotation compensation
# (M5011) exist there, so unlike the v0.6.0 port those need no special-casing.
#
# Design assumptions carried over unchanged from the legacy post:
#
# - Complex functionality (tool changes, WCS probing, tool length setting) is
#   handled in firmware. This post emits a single macro call and lets RRF
#   decide how to service it.
# - Your G27 (Park) macro raises Z away from the work piece _before_ M5.
# - Macros and firmware are responsible for safety checks.
#
# What the base PostProcessor class now handles, so it is NOT reimplemented here:
#   header construction, line numbering, comment formatting, coordinate/feed
#   precision, modal deduplication, canned-cycle expansion, XY-before-Z
#   decomposition, spindle spin-up dwell, coolant dwell, rapid translation.
# Those are driven by the `output` and `processing` sections of the .fcm file.

from typing import Any, Dict, List
import inspect
import json
import math
from decimal import ROUND_HALF_UP, Decimal
import os
import re

from Path.Post.Processor import PostProcessor
import Constants
import Path
import FreeCAD

translate = FreeCAD.Qt.translate

Values = Dict[str, Any]

# Marks this module as a machine-flow post so Path.Preferences.classifyPostProcessor()
# reports "machine" and the Machine editor offers it in the postprocessor dropdown.
POST_TYPE = "machine"


class RELEASE:
    VERSION = "%%NXT_VERSION%%"
    VENDOR = "Millennium Machines"


class PROBE:
    AT_START = "AT_START"
    ON_CHANGE = "ON_CHANGE"
    NONE = "NONE"


class GCODES:
    PARK = "G27"
    HOME = "G28"
    PROBE_OPERATOR = "G6600"
    PROBE_REFERENCE_SURFACE = "G6511"


class MCODES:
    ADD_TOOL = "M4000"
    VERSION_CHECK = "M4005"
    ENABLE_ROTATION_COMPENSATION = "M5011"
    VSSC_ENABLE = "M7000"
    VSSC_DISABLE = "M7001"
    SHOW_DIALOG = "M3000"


# WCS G-code -> offset number, used to build probe calls.
WCS_OFFSETS = {
    "G54": 1,
    "G55": 2,
    "G56": 3,
    "G57": 4,
    "G58": 5,
    "G59": 6,
    "G59.1": 7,
    "G59.2": 8,
    "G59.3": 9,
}

# Spindle codes get a .9 suffix so RRF waits for the spindle to reach speed.
# Coolant M-codes are inserted into the operation Path by Path/Op/Base.py in
# FreeCAD 26.3, so the post never generates them -- it only labels them.
COOLANT_LABELS = {
    "M7": "Coolant on: Mist",
    "M07": "Coolant on: Mist",
    "M8": "Coolant on: Flood",
    "M08": "Coolant on: Flood",
    "M9": "Coolant off",
    "M09": "Coolant off",
}

SPINDLE_START = ("M3", "M03", "M4", "M04")
SPINDLE_STOP = ("M5", "M05")
SPINDLE_WAIT_SUFFIX = ".9"

# Canned-cycle mode commands dropped for parity with the legacy post, which
# lists them in _UNSUPPORTED and has never emitted G80.
#
# NOTE: this is the one nxt-specific divergence from the MillenniumOS post's
# reasoning. nxt DOES implement these as real modal state -- macros/canned/G80.g
# clears global.nxtCannedCycle and G98.g/G99.g set global.nxtCannedRetractMode --
# whereas RRF treats G83 as one-shot with an explicit R and has nothing to cancel.
# They are still dropped here so machine-flow output matches what nxt users
# already get from the legacy post, which still carries _UNSUPPORTED = [98, 99]
# on the v0.7.0 line. Emitting them is a behaviour change that needs validating
# against the canned-cycle macros first; until then, do not remove entries from
# this tuple without testing a drilling job on real hardware.
UNSUPPORTED_MODAL = ("G80", "G98", "G99")

# Plane-select commands, and the first arc after one must restate its start pose.
# See _force_arc_start_after_plane_change() for why.
PLANE_COMMANDS = ("G17", "G18", "G19")
PLANE_NAMES = {"G17": "XY", "G18": "XZ", "G19": "YZ"}
ARC_COMMANDS = ("G2", "G02", "G3", "G03")

# Axis words a restated arc start carries. X and Y only, never Z, matching the
# legacy FreeCAD post. Note nxt.cps restates the two in-plane axes instead
# (X/Z for G18, Y/Z for G19); the two posts differ here deliberately for now.
ARC_START_AXES = ("X", "Y")

# Marks the G1 this post injects ahead of an arc, so _convert_linear_move()
# knows to emit it in full rather than let it be suppressed as a no-op.
ARC_START_ANNOTATION = "nxt_arc_start"

# Commands treated as motion when reordering the approach at operation start.
MOVE_COMMANDS = (
    "G0", "G00", "G1", "G01", "G2", "G02", "G3", "G03",
    "G73", "G81", "G82", "G83",
)

# Inverse-time feed for G1 moves that turn a rotary axis, such as FreeCAD's Rotary Surface
# operation. Whenever X, Y or Z moves, RRF applies a units-per-minute F to the linear distance
# alone, so on a move with little X or Z travel the rotary can turn far faster than the feed
# meant, up to its M203 limit. In G93 a move takes 1/F minutes instead, and RRF needs F on every
# G1. The post works that F out from the tool tip's path over the part.
FEED_INVERSE_TIME = "G93"
FEED_UNITS_PER_MINUTE = "G94"
LINEAR_MOVES = ("G1", "G01")
FEED_MOVES = LINEAR_MOVES + ARC_COMMANDS
LINEAR_WORDS = ("X", "Y", "Z")
ROTARY_WORDS = ("A", "B", "C")
INVERSE_TIME_DECIMALS = 4
# F for a move whose tool tip hardly moves over the part, as on the rotary centreline. RRF still
# holds each axis to its M203 speed. The Fusion post uses the same ceiling.
INVERSE_TIME_MAX = 99999.9999
# The tool-tip path is summed in steps of at most this many degrees.
ROTARY_PATH_STEP_DEG = 1.0
# Angles slightly outside an axis limit are rounding, not a problem.
ROTARY_LIMIT_TOLERANCE = 1e-6

# FreeCAD's Rotary Surface operation turns the rotary the opposite way to indexed operations
# (https://github.com/FreeCAD/FreeCAD/issues/34792). At angle A it cuts the material that the
# work-plane solver, and the Fusion post, bring under the tool at -A, so a part that is not
# symmetric front to back would come out mirrored. Until FreeCAD fixes that, the post reverses
# the rotary angles of Rotary Surface operations so they turn like everything else.
#
# REMOVE WHEN FREECAD FIXES IT (MOS-nxt issue #112): with a fixed FreeCAD this reversal is what
# mirrors the part. Set it to False then, and decide how to treat older FreeCAD builds.
REVERSE_ROTARY_SURFACE = True
ROTARY_SURFACE_REVERSED_COMMENT = (
    "(Rotary Surface: rotary angles reversed to match indexed operations)"
)

# nxt custom codes must appear in supported_commands or
# convert_command_to_gcode() raises CAMValueError.
NXT_EXTRA_COMMANDS = [
    "G27",
    "G6511",
    "G6600",
    "M3.9",
    "M4.9",
    "M5.9",
    "M3000",
    "M4000",
    "M4005",
    "M5011",
    "M7000",
    "M7001",
]


def rotate_about(point, axis, degrees):
    """`point` turned by `degrees` about the unit vector `axis` through the origin (right-hand rule)."""
    x, y, z = point
    ux, uy, uz = axis
    c = math.cos(math.radians(degrees))
    s = math.sin(math.radians(degrees))
    dot = ux * x + uy * y + uz * z
    return (
        x * c + (uy * z - uz * y) * s + ux * dot * (1 - c),
        y * c + (uz * x - ux * z) * s + uy * dot * (1 - c),
        z * c + (ux * y - uy * x) * s + uz * dot * (1 - c),
    )


def rotary_tip_path(start, end, sweep, axis):
    """Length of the tool tip's path over the part for a G1 that turns one rotary axis.

    `start` and `end` are the tip's work coordinates (X, Y, Z), `sweep` is how far the axis
    turns in degrees, and `axis` is its unit vector. The rotary centreline must pass through
    work zero. The machine moves every axis in step, so the tip is followed in the part's frame.
    The rotary turns the part by +A about its axis, as FreeCAD's work-plane solver and the
    Fusion post have it, so the tip at work position p and angle a sits at p turned by -a. The
    sign only matters when the tip also moves around the axis.
    """
    steps = max(1, math.ceil(abs(sweep) / ROTARY_PATH_STEP_DEG))
    length = 0.0
    previous = tuple(start)
    for i in range(1, steps + 1):
        t = i / steps
        point = tuple(s + (e - s) * t for s, e in zip(start, end))
        here = rotate_about(point, axis, -sweep * t)
        length += math.dist(previous, here)
        previous = here
    return length


def inverse_time_word(feed_per_minute, length):
    """The F word value of a G93 move of tool-tip `length` at `feed_per_minute`, in the same unit.

    It is 1 / (minutes the move takes), so a longer path gives a smaller F.
    """
    value = INVERSE_TIME_MAX if length <= 1e-9 else min(feed_per_minute / length, INVERSE_TIME_MAX)
    text = f"{value:.{INVERSE_TIME_DECIMALS}f}".rstrip("0").rstrip(".")
    if float(text) <= 0:  # a move of more than 20000 minutes still needs a positive F
        text = f"{10 ** -INVERSE_TIME_DECIMALS:.{INVERSE_TIME_DECIMALS}f}"
    return text


def is_rotary_surface(op):
    """True for FreeCAD's Rotary Surface operation."""
    return type(getattr(op, "Proxy", None)).__name__ == "ObjectRotarySurface"


def reverse_rotary_angles(commands):
    """`commands` with every rotary angle negated; commands without one are passed through."""
    result = []
    for command in commands:
        params = command.Parameters
        if not any(word in params for word in ROTARY_WORDS):
            result.append(command)
            continue
        reversed_params = {
            word: (-value or 0.0) if word in ROTARY_WORDS else value  # no -0.0
            for word, value in params.items()
        }
        result.append(Path.Command(command.Name, reversed_params, dict(command.Annotations)))
    return result


def rotary_feed_mode_problem(op):
    """Why `op` can't be posted with inverse-time feeds, or None.

    Rotary Surface's Feed Mode "Surface Speed" writes F as degrees per minute for a controller
    that reads it that way on rotary moves. The post reads F as the tool-tip feed, so that F
    would run several times too fast at small radii.
    """
    if not is_rotary_surface(op):
        return None
    if str(getattr(op, "FeedMode", "")) != "SurfaceSpeed":
        return None
    return (
        f"{getattr(op, 'Label', 'Rotary Surface')}: Feed Mode 'Surface Speed' writes F in "
        "degrees per minute, but the post takes F as the tool-tip feed to work out its "
        "inverse-time (G93) feeds. Set Feed Mode to Axial Only."
    )


def rrf_safe_string(s):
    """RRF strings disallow some characters; quotes must be doubled."""
    return re.sub(r'([^"0-9a-z\.:,=_\-\s])', "", s, flags=re.IGNORECASE).replace('"', '""')


def fmt_mm(value):
    """A length in mm at 3 decimals without trailing zeros, e.g. 1.5875 -> 1.588, 19.05 -> 19.05."""
    return f"{value:.3f}".rstrip("0").rstrip(".")


# ----------------------------------------------------------------------
# Tool numbers
# ----------------------------------------------------------------------
# RRF has a fixed number of tool slots (MaxTools in RRF's Configuration.h), and
# nxt keeps the last one for the touch probe (nxt-boot.g forces nxtProbeToolID
# to 49). M4000 aborts on any other number, so a job using one stops at its
# first line. FreeCAD numbers tools per job, so a job can easily pick T50+.

RRF_TOOL_SLOTS = 50
NXT_PROBE_TOOL = RRF_TOOL_SLOTS - 1


def nxt_tool_number_problem(number):
    """Why nxt cannot use this tool number, or None if it can."""
    if number == NXT_PROBE_TOOL:
        return f"T{number} is reserved for the nxt touch probe"
    if number < 0 or number >= RRF_TOOL_SLOTS:
        return f"T{number} is outside RRF's {RRF_TOOL_SLOTS} tool slots"
    return None


def nxt_tool_number_message(tools):
    """Error text for (number, label) pairs nxt cannot use, or "" if all are fine."""
    bad = [(n, label) for n, label in tools if nxt_tool_number_problem(n)]
    if not bad:
        return ""
    names = ", ".join(f"{label} (T{n})" for n, label in sorted(bad))
    return (
        f"nxt tool numbers must be 0 to {NXT_PROBE_TOOL - 1}: RRF has "
        f"{RRF_TOOL_SLOTS} tool slots and T{NXT_PROBE_TOOL} is the touch probe. "
        f"Renumber these tool controllers in the job: {names}."
    )


# ----------------------------------------------------------------------
# MQTT tool telemetry (optional, off by default)
# ----------------------------------------------------------------------
# With mqtt_telemetry on, the preamble connects RRF's MQTT client to the broker
# and every tool change publishes JSON payloads to duet/<device>/tool with
# M118 P6. Topic and payload match the Fusion 360 post (nxt.cps):
#
#   {"event":"load","tool_number":5,"tool_name":"6mm Endmill","previous_tool":3,
#    "job_file":"part.gcode"}
#   {"event":"start"|"change","tool_number":5,"tool_name":"6mm Endmill",
#    "previous_tool":3,"next_tool":7,"next_tool_name":"Spot Drill","job_file":"part.gcode"}
#
# "load" comes just before the T word, after an M400, so it arrives when the
# machine stops for the change: the tool to put in. "start" or "change" follows
# the T word, once the tool is in. "start" is the first tool of each output file;
# previous_tool is omitted then.
# tool_name is the name M4000 gives the tool, left out when the job has none.
# next_tool is the next different tool this output file changes to, null after
# its last tool change; next_tool_name is that tool's name.
#
# Each operation also publishes to duet/<device>/op as it starts, and the end of
# each output file publishes an "end" event:
#
#   {"event":"op","op_index":3,"op_count":7,"op_name":"Adaptive","tool_number":5,
#    "next_op_name":"Profile","next_op_tool":3,"job_file":"part.gcode"}
#   {"event":"end","op_count":7,"job_file":"part.gcode"}
#
# At the start of each file, after the MQTT connect, every tool the job uses
# publishes its details to duet/<device>/tooldef/<tool number> (rpm: its first use):
#
#   {"event":"tool","tool_number":5,"tool_name":"6mm Endmill","diameter":6,
#    "flutes":3,"rpm":18000}
#
# Within each operation, the first feed move at each new cutting height (a move at
# constant Z, at least MQTT_Z_MIN_STEP from the last height published) publishes
# that height to duet/<device>/z; each operation publishes its first height:
#
#   {"event":"z","z":-9.5}
#
# Every publish is retained (M118 R1), so a display that connects later gets
# the latest tool event, op event and each tool's details from the broker
# straight away. The broker keeps the last message of each topic.
#
# next_op_name is null on the file's last operation. RRF runs an M118 when it
# reads the line, ahead of the queued moves, so an op event can arrive a little
# before the machine reaches that operation.
# These helpers do not touch FreeCAD, so test_nxt_machine.py runs them without it.

#: DSF rejects serialised codes over ~256 characters; stay well under.
MQTT_M118_MAX = 240

#: Compacting order for an M118 line over MQTT_M118_MAX: (key, True) shortens a
#: string to at least 8 characters plus "~", (key, False) drops the key.
MQTT_COMPACT_STEPS = (
    ("next_tool_name", True), ("next_tool_name", False),
    ("tool_name", True), ("tool_name", False),
    ("job_file", True),
    ("next_tool", False), ("previous_tool", False), ("job_file", False),
)

#: The same for op and end events on duet/<device>/op.
MQTT_OP_COMPACT_STEPS = (
    ("next_op_name", True), ("op_name", True), ("job_file", True),
    ("next_op_tool", False), ("job_file", False), ("next_op_name", False), ("op_name", False),
)

#: The same for the tool details on duet/<device>/tooldef.
MQTT_TOOLDEF_COMPACT_STEPS = (
    ("tool_name", True), ("tool_name", False), ("rpm", False), ("flutes", False),
    ("diameter", False),
)

#: Least distance from every height an operation has published already that publishes a new
#: z event, in mm. Each level publishes once per operation, so 3D passes, which go back to the
#: same flat levels row after row, don't flood the broker.
MQTT_Z_MIN_STEP = 0.1

#: One word of a G-code line, such as X12.5 or G1.
MQTT_GCODE_WORD = re.compile(r"([A-Z])(-?[0-9]*\.?[0-9]+)")

#: Canned cycles: their Z word is the hole's depth, not a move.
MQTT_CANNED_CYCLES = (73, 74, 76, 81, 82, 83, 84, 85, 86, 87, 88, 89)

#: A line number and block delete in front of a G-code line, such as "/N100 ".
MQTT_GCODE_PREFIX = re.compile(r"^(?:/\s*)?(?:N\d+\s*)?")

#: First letters of the lines that can move or change the modal state followed for z events;
#: M, S and T lines (and the M118 publishes, whose strings could hold such words) can't.
MQTT_GCODE_MOVE_LETTERS = "GXYZIJKRFABC"

#: G codes whose axis words are not a move in work coordinates.
MQTT_NOT_A_MOVE = (4, 10)
MQTT_POSITION_UNKNOWN = (28, 30, 53, 92)

#: next_tool when the post can't tell which tool comes next: leaves it out.
MQTT_NEXT_UNKNOWN = object()

#: job_file used when no usable name is known.
MQTT_DEFAULT_JOB_FILE = "job.gcode"


def mqtt_sanitize_segment(value):
    """Reduce a topic segment (the device ID) to characters that are safe in a topic."""
    return re.sub(r"[^0-9a-zA-Z._-]", "", str(value or "").strip())


def mqtt_sanitize_host(value):
    """Reduce a broker host to hostname or IP characters, so it cannot break out of its quotes."""
    return re.sub(r"[^0-9a-zA-Z._:\-]", "", str(value or "").strip())


def mqtt_text(value, limit):
    """Payload text: at most `limit` characters, only those RRF strings hold, without quotes.

    Parentheses go too: in CNC mode RRF reads them as a comment.
    """
    return re.sub(r"[^0-9a-zA-Z.:,=_\- ]", "", str(value or "")[:limit]).strip()


def mqtt_tool_name(label):
    """The payload's tool name: the M4000 S name (32 characters, rrf_safe_string) without quotes."""
    return mqtt_text(label, 32)


def mqtt_looks_like_job_file_name(name):
    """False for a name a collector cannot map back to a CAM job.

    That is an empty name, one with no letters or digits, or a bare program
    number such as "8910" or "8910.gcode".
    """
    text = str(name or "").strip()
    if not re.search(r"[0-9a-zA-Z]", text):
        return False
    if re.fullmatch(r"[0-9]+", text):
        return False
    if re.fullmatch(r"[0-9]+\.(gcode|g|gc|nc|tap|cnc)", text, flags=re.IGNORECASE):
        return False
    return True


def mqtt_job_file_name(*candidates):
    """The first candidate that makes a usable job_file, else MQTT_DEFAULT_JOB_FILE.

    Each candidate is cut to its basename and to characters that are safe
    inside the payload, at most 64 of them.
    """
    for candidate in candidates:
        if not candidate:
            continue
        name = os.path.basename(str(candidate).replace("\\", "/"))
        name = re.sub(r"[^0-9a-zA-Z._\- ]", "", name).strip()[:64]
        if mqtt_looks_like_job_file_name(name):
            return name
    return MQTT_DEFAULT_JOB_FILE


def mqtt_connect_lines(device_id, host, port):
    """Preamble block that (re)connects RRF's MQTT client before the first publish.

    From the second job on MQTT is already enabled, and both RRF (standalone)
    and DSF (SBC) then refuse M586.4, and DSF also refuses M586 P4 S1. M586 P4 S0
    disables it first; that is harmless when it was already off.
    The waits are G4 S (seconds); G4 P would be milliseconds. The first lets the
    earlier session close before the client is reconfigured, the second gives the
    broker connection time to come up before the first M118.
    """
    return [
        "(MQTT: connect the RRF client to the broker)",
        "M586 P4 S0",
        "G4 S2",
        f'M586.4 C"{device_id}"',
        f'M586 P4 H"{host}" R{int(port)} S1',
        "G4 S3",
    ]


def mqtt_tool_publish_line(
    device_id, event, tool_number, previous_tool=None, job_file="", tool_name="",
    next_tool=MQTT_NEXT_UNKNOWN, next_tool_name="",
):
    """An M118 P6 line publishing one tool event, at most MQTT_M118_MAX characters.

    next_tool is a tool number, None for "no more tool changes in this file"
    (published as null), or MQTT_NEXT_UNKNOWN to leave it out. Over the limit,
    the keys are shortened or dropped in MQTT_COMPACT_STEPS order. Raises
    ValueError if even the bare payload is too long.
    """
    topic = f"duet/{device_id}/tool"
    payload = {"event": event, "tool_number": int(tool_number)}
    if tool_name:
        payload["tool_name"] = tool_name
    if previous_tool is not None and int(previous_tool) >= 0:
        payload["previous_tool"] = int(previous_tool)
    if next_tool is not MQTT_NEXT_UNKNOWN:
        payload["next_tool"] = None if next_tool is None else int(next_tool)
        if next_tool is not None and next_tool_name:
            payload["next_tool_name"] = next_tool_name
    if job_file:
        payload["job_file"] = job_file
    return mqtt_publish_line(topic, payload, MQTT_COMPACT_STEPS, retain=True)


def mqtt_op_publish_line(device_id, op_index, op_count, op_name, tool_number=None,
                         next_op_name=None, next_op_tool=None, job_file=""):
    """An M118 P6 line publishing an operation start to duet/<device>/op.

    next_op_name None means this is the file's last operation (published as null).
    """
    payload = {"event": "op", "op_index": int(op_index), "op_count": int(op_count),
               "op_name": op_name}
    if tool_number is not None:
        payload["tool_number"] = int(tool_number)
    payload["next_op_name"] = next_op_name
    if next_op_name is not None and next_op_tool is not None:
        payload["next_op_tool"] = int(next_op_tool)
    if job_file:
        payload["job_file"] = job_file
    return mqtt_publish_line(f"duet/{device_id}/op", payload, MQTT_OP_COMPACT_STEPS, retain=True)


def mqtt_number(value, places=3):
    """A length or speed for the payload: at most `places` decimals, a whole number as an int.

    Halves round up from the float's exact value, like JavaScript's toFixed() and
    Math.round() in the Fusion post, so both posts give the same digits.
    """
    exact = Decimal(float(value)).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    return int(exact) if exact == exact.to_integral_value() else float(exact)


def mqtt_tooldef_publish_line(device_id, tool_number, tool_name="", diameter=None, flutes=None,
                              rpm=None):
    """An M118 P6 line publishing one tool's details to duet/<device>/tooldef/<tool number>.

    diameter is in mm. Unknown or zero values are left out. One topic per tool, so
    the broker keeps every tool's details, not only the last one's.
    """
    payload = {"event": "tool", "tool_number": int(tool_number)}
    if tool_name:
        payload["tool_name"] = tool_name
    if diameter:
        payload["diameter"] = mqtt_number(diameter)
    if flutes:
        payload["flutes"] = int(flutes)
    if rpm:
        payload["rpm"] = int(mqtt_number(rpm, 0))
    return mqtt_publish_line(f"duet/{device_id}/tooldef/{int(tool_number)}", payload,
                             MQTT_TOOLDEF_COMPACT_STEPS, retain=True)


def mqtt_z_publish_line(device_id, z):
    """An M118 P6 line publishing a cutting height to duet/<device>/z."""
    return mqtt_publish_line(f"duet/{device_id}/z", {"event": "z", "z": mqtt_number(z)}, (), retain=True)


def mqtt_end_publish_line(device_id, op_count, job_file=""):
    """An M118 P6 line publishing the end of an output file to duet/<device>/op."""
    payload = {"event": "end", "op_count": int(op_count)}
    if job_file:
        payload["job_file"] = job_file
    return mqtt_publish_line(f"duet/{device_id}/op", payload, MQTT_OP_COMPACT_STEPS, retain=True)


def mqtt_publish_line(topic, payload, steps, retain=False):
    """`M118 P6 S"<payload as JSON>" T"<topic>"`, compacted by `steps` to MQTT_M118_MAX characters.

    retain adds R1, so the broker keeps the message for clients that subscribe later.
    (key, True) shortens a string value to at least 8 characters plus "~";
    (key, False) drops the key. Raises ValueError if that isn't enough.
    """

    def render(data):
        body = json.dumps(data, separators=(",", ":"), ensure_ascii=True)
        return 'M118 P6 S"{}" T"{}"{}'.format(body.replace('"', '""'), topic, " R1" if retain else "")

    line = render(payload)
    while len(line) > MQTT_M118_MAX:
        for key, shorten in steps:
            if key not in payload:
                continue
            value = payload[key]
            if not shorten:
                del payload[key]
                break
            if isinstance(value, str) and len(value) > 12:
                payload[key] = value[: max(8, len(value) - 16)].rstrip() + "~"
                break
        else:
            raise ValueError(
                f"MQTT M118 line is {len(line)} characters after compacting "
                f"(limit {MQTT_M118_MAX}); shorten the MQTT Device ID."
            )
        line = render(payload)
    return line


class NxtMachine(PostProcessor):
    """nxt post processor using the machine-based flow."""

    # ------------------------------------------------------------------
    # Property schema
    # ------------------------------------------------------------------

    @classmethod
    def get_common_property_schema(cls):
        """Override base defaults with nxt values."""
        common_props = super().get_common_property_schema()

        for prop in common_props:
            name = prop["name"]
            if name == "file_extension":
                prop["default"] = "gcode"
            elif name == "supports_tool_radius_compensation":
                # nxt does not use G41/G42; compensation happens in CAM.
                prop["default"] = False
            elif name == "supported_commands":
                existing = prop["default"].split("\n")
                prop["default"] = "\n".join(existing + NXT_EXTRA_COMMANDS)
            elif name == "drill_cycles_to_translate":
                # nxt/RRF implements G73/G81/G83 natively -- verified in
                # legacy output, which emits "G83 F99 Q4.05 R3 Z-43.468" unexpanded.
                # Leave empty so the base class passes canned cycles through.
                prop["default"] = ""
            elif name == "preamble":
                # Movement configuration only. Everything else that the legacy
                # post emitted up front is built in _expand_prefix() because it
                # depends on the job (tool table, used WCSs).
                # G21 is emitted separately by _collect_unit_command() from
                # output.units, so including it here would duplicate it.
                prop["default"] = "G90\nG94"
            elif name == "postamble":
                # Park first: G27 lifts Z clear before stopping the spindle.
                prop["default"] = "M9\nG27"
            elif name == "safetyblock":
                prop["default"] = ""

        return common_props

    @classmethod
    def get_property_schema(cls):
        """nxt-specific properties, editable in the Machine editor."""
        return [
            {
                "name": "nxt_version",
                "type": "string",
                "label": translate("CAM", "nxt Version"),
                "default": RELEASE.VERSION,
                "help": translate(
                    "CAM",
                    "nxt version this post targets. Emitted in the M4005 "
                    "version check so firmware can refuse mismatched G-code.",
                ),
            },
            {
                "name": "version_check",
                "type": "bool",
                "label": translate("CAM", "Version Check"),
                "default": True,
                "help": translate(
                    "CAM",
                    "Emit M4005 to verify the nxt version installed in RRF "
                    "matches the version this post targets.",
                ),
            },
            {
                "name": "output_tools",
                "type": "bool",
                "label": translate("CAM", "Output Tool Details"),
                "default": True,
                "help": translate(
                    "CAM",
                    "Emit M4000 tool definitions in the preamble. Disabling this makes "
                    "tool changes considerably harder for the operator.",
                ),
            },
            {
                "name": "output_job_setup",
                "type": "bool",
                "label": translate("CAM", "Output Job Setup"),
                "default": True,
                "help": translate(
                    "CAM",
                    "Emit supplemental setup commands (homing, reference surface probe, "
                    "WCS probing). Disable to drive setup manually.",
                ),
            },
            {
                "name": "home_before_start",
                "type": "bool",
                "label": translate("CAM", "Home Before Start"),
                "default": False,
                "help": translate("CAM", "Emit G28 to home all axes before any operations."),
            },
            {
                "name": "probe_mode",
                "type": "choice",
                "runtime": True,
                "label": translate("CAM", "WCS Probing Mode"),
                "default": PROBE.ON_CHANGE,
                "choices": [PROBE.AT_START, PROBE.ON_CHANGE, PROBE.NONE],
                "help": translate(
                    "CAM",
                    "AT_START probes every used WCS up front; ON_CHANGE probes each WCS "
                    "just before switching into it; NONE skips probing entirely.",
                ),
            },
            {
                "name": "allow_zero_rpm",
                "type": "bool",
                "label": translate("CAM", "Allow Zero RPM"),
                "default": False,
                "help": translate(
                    "CAM",
                    "Permit posting operations with a stationary spindle. Useful for "
                    "drag knives; leave disabled for milling.",
                ),
            },
            {
                "name": "vssc",
                "type": "bool",
                "runtime": True,
                "label": translate("CAM", "Variable Spindle Speed Control"),
                "default": True,
                "help": translate(
                    "CAM",
                    "Vary spindle speed around the requested RPM to avoid harmonic "
                    "resonance between tool and work piece.",
                ),
            },
            {
                "name": "vssc_period",
                "type": "int",
                "runtime": True,
                "label": translate("CAM", "VSSC Period (ms)"),
                "default": 4000,
                "min": 100,
                "max": 60000,
                "help": translate("CAM", "Period over which RPM is varied, in milliseconds."),
            },
            {
                "name": "vssc_variance",
                "type": "int",
                "runtime": True,
                "label": translate("CAM", "VSSC Variance (RPM)"),
                "default": 200,
                "min": 0,
                "max": 5000,
                "help": translate("CAM", "Variance around target RPM when VSSC is enabled."),
            },
            {
                "name": "mqtt_telemetry",
                "type": "bool",
                "label": translate("CAM", "MQTT Tool Telemetry"),
                "default": False,
                "help": translate(
                    "CAM",
                    "Connect RRF's MQTT client at job start and publish tool changes, "
                    "operations and tool details under duet/<device>/ with M118 P6 (retained). "
                    "Needs MQTT Device ID and MQTT Broker Host.",
                ),
            },
            {
                "name": "mqtt_device_id",
                "type": "string",
                "scope": "machine",
                "label": translate("CAM", "MQTT Device ID"),
                "default": "",
                "help": translate(
                    "CAM",
                    "Device segment of the duet/<device>/tool topic, also used as the "
                    "RRF MQTT client ID. Must match your collector.",
                ),
            },
            {
                "name": "mqtt_broker_host",
                "type": "string",
                "scope": "machine",
                "label": translate("CAM", "MQTT Broker Host"),
                "default": "",
                "help": translate(
                    "CAM",
                    "Broker for M586 P4, without mqtt://. A standalone board needs an IPv4 "
                    "address such as 192.168.1.10; a hostname only works in SBC mode.",
                ),
            },
            {
                "name": "mqtt_broker_port",
                "type": "int",
                "scope": "machine",
                "label": translate("CAM", "MQTT Broker Port"),
                "default": 1883,
                "min": 1,
                "max": 65535,
                "help": translate("CAM", "Broker TCP port for M586 P4."),
            },
            {
                "name": "mqtt_job_file",
                "type": "string",
                "scope": "run",
                "label": translate("CAM", "MQTT Job File Name"),
                "default": "",
                "help": translate(
                    "CAM",
                    "job_file to publish for this export. Leave blank to use the name "
                    "of the file FreeCAD writes, or the document name if that is only "
                    "a program number.",
                ),
            },
        ]

    # ------------------------------------------------------------------
    # Construction
    # ------------------------------------------------------------------

    def __init__(
        self,
        job,
        tooltip=translate("CAM", "nxt post processor (machine flow)"),
        tooltipargs=[],
        units="Metric",
    ) -> None:
        super().__init__(job=job, tooltip=tooltip, tooltipargs=tooltipargs, units=units)
        self._used_wcs: List[int] = []
        self._active_wcs = False
        # Inverse-time feed state: whether the output is in G93, and whether the next feed move
        # must restate its units-per-minute F after the switch back to G94.
        self._inverse_time = False
        self._restate_feed = False
        # MQTT telemetry state, reset per export and per output file (section).
        self._mqtt_filenames = None
        self._mqtt_job_file = MQTT_DEFAULT_JOB_FILE
        self._mqtt_previous_tool = None
        self._mqtt_tool_names: Dict[int, str] = {}
        self._mqtt_tool_order: List[int] = []  # tool changes in this output file
        self._mqtt_order_pos = 0
        self._mqtt_ops: List[tuple] = []  # (name, tool number) of each operation in this file
        self._mqtt_op_pos = 0
        self._mqtt_motion = None  # modal G0-G3 of the output so far (None in a canned cycle)
        self._mqtt_plane = 17  # modal G17/G18/G19 of the output so far
        self._mqtt_pos = {"X": None, "Y": None, "Z": None}  # modal position of the output so far
        self._mqtt_pub_zs: List[float] = []  # the cutting heights published in this operation
        Path.Log.debug("nxt machine post processor initialized.")

    def init_values(self, values: Values) -> None:
        super().init_values(values)
        values["POSTPROCESSOR_FILE_NAME"] = __name__


    # ------------------------------------------------------------------
    # Number formatting
    # ------------------------------------------------------------------

    #: Cached arity check for the base format_parameter(). The command_name
    #: argument was added partway through the 26.x CAM rework, so builds differ.
    _parent_takes_command_name = None

    @classmethod
    def _parent_format_accepts_command_name(cls):
        if cls._parent_takes_command_name is None:
            try:
                params = inspect.signature(
                    super(NxtMachine, cls).format_parameter
                ).parameters
                cls._parent_takes_command_name = "command_name" in params or any(
                    p.kind in (p.VAR_POSITIONAL, p.VAR_KEYWORD) for p in params.values()
                )
            except (TypeError, ValueError):
                cls._parent_takes_command_name = False
        return cls._parent_takes_command_name

    def format_parameter(self, param_name, value, command_name=None):
        """Strip trailing zeros and normalise negative zero.

        The base class emits fixed-precision values (X141.500, F1096.0). The
        legacy post stripped trailing zeros and the decimal point, and mapped
        "-0" to "0", giving X141.5 / F1096 / X0. Reproduce that so output is
        diffable against the legacy post and stays readable on the DWC console.
        """
        if self._parent_format_accepts_command_name():
            formatted = super().format_parameter(param_name, value, command_name)
        else:
            formatted = super().format_parameter(param_name, value)

        if not isinstance(formatted, str):
            return formatted

        if "." in formatted:
            formatted = formatted.rstrip("0").rstrip(".")

        if formatted == "-0":
            formatted = "0"

        return formatted

    # ------------------------------------------------------------------
    # Header sanitisation
    # ------------------------------------------------------------------

    @classmethod
    def _sanitize_comment_text(cls, value):
        """Replace round brackets so text cannot break out of a G-code comment.

        Recurses into the lists and tuples the header builder stores (tools are
        (number, label) pairs, fixtures and notes are plain lists).
        """
        if isinstance(value, str):
            return value.replace("(", "[").replace(")", "]")
        if isinstance(value, list):
            return [cls._sanitize_comment_text(v) for v in value]
        if isinstance(value, tuple):
            return tuple(cls._sanitize_comment_text(v) for v in value)
        return value

    def _build_header(self, postables):
        """Strip round brackets out of every header value before it is emitted.

        Upstream builds each header line as Path.Command(f"(Machine: {name})"),
        and Path.Command drops a nested "(" while keeping its ")". A machine
        named "Milo V1.6 (beta)" therefore lands in the file as
        "(Machine: Milo V1.6 beta])" -- the name is mangled and the comment is
        briefly unbalanced. The same applies to any user-supplied text that
        reaches the header: tool labels, document names and the project file
        path, none of which we control.

        Sanitising the populated builder rather than reimplementing
        _build_header means new upstream header fields are covered too, since
        this walks whatever the builder ended up holding.
        """
        header = super()._build_header(postables)
        for name, value in vars(header).items():
            setattr(header, name, self._sanitize_comment_text(value))
        return header

    # ------------------------------------------------------------------
    # Preamble construction
    # ------------------------------------------------------------------

    @staticmethod
    def _tool_flutes(tool):
        """Flute count for M4000 F, or None when the shape has none or it is unset (0)."""
        value = getattr(tool, "Flutes", None)
        if isinstance(value, bool):
            return None
        try:
            flutes = int(value)
        except (TypeError, ValueError):
            return None
        if flutes != value or flutes <= 0:
            return None
        return flutes

    @staticmethod
    def _tool_flute_length_mm(tool):
        """Flute length (CuttingEdgeHeight) in mm for M4000 L, or None when absent or 0."""
        value = getattr(tool, "CuttingEdgeHeight", None)
        if value is None:
            return None
        try:
            length = float(value.getValueAs("mm"))
        except (AttributeError, TypeError, ValueError):
            return None
        if not math.isfinite(length) or length <= 0:
            return None
        return length

    @staticmethod
    def _tool_labels(postables):
        """tool_number -> tool controller label (without "TC: "), first one wins."""
        tools: Dict[int, str] = {}
        for _section_name, sublist in postables:
            for item in sublist:
                if item.item_type != "tool_controller":
                    continue
                number = item.data.get("tool_number")
                if number is not None:
                    tools.setdefault(int(number), item.label.replace("TC: ", "").strip())
        return tools

    def _check_tool_numbers(self, postables):
        """Refuse to post a tool number nxt cannot use, see nxt_tool_number_problem().

        Checked whether or not M4000 lines are emitted: RRF rejects the T word too.
        """
        message = nxt_tool_number_message(self._tool_labels(postables).items())
        if message:
            raise ValueError(message)

    def _check_rotary_feed_modes(self, postables):
        """Refuse an operation whose F the inverse-time feeds can't use, see rotary_feed_mode_problem()."""
        for _, sublist in postables:
            for item in sublist:
                if getattr(item, "item_type", None) != "operation":
                    continue
                message = rotary_feed_mode_problem(self._wrapped_op(getattr(item, "source", None)))
                if message:
                    raise ValueError(message)

    def _reverse_rotary_surface(self, postables):
        """Reverse the rotary angles of Rotary Surface operations, see REVERSE_ROTARY_SURFACE.

        Runs before anything reads the angles: the limit check, the duplicate suppression and
        the inverse-time feeds all see the reversed values. A comment after the operation's
        leading comments says so in the output.
        """
        if not REVERSE_ROTARY_SURFACE:
            return
        for _, sublist in postables:
            for item in sublist:
                if getattr(item, "item_type", None) != "operation":
                    continue
                if not is_rotary_surface(self._wrapped_op(getattr(item, "source", None))):
                    continue
                commands = list(item.path.Commands) if getattr(item, "path", None) else []
                if not commands:
                    continue
                lead = 0
                while lead < len(commands) and commands[lead].Name.startswith("("):
                    lead += 1
                item.path = Path.Path(
                    commands[:lead]
                    + [Path.Command(ROTARY_SURFACE_REVERSED_COMMENT)]
                    + reverse_rotary_angles(commands[lead:])
                )

    @staticmethod
    def _job_tool_numbers(job):
        """(number, label) for the tool controller of each active operation in the job.

        A dressup has no tool controller of its own; FreeCAD's helpers follow
        its Base down to the operation it wraps.
        """
        try:
            from Path.Base.Util import activeForOp, toolControllerForOp
        except ImportError:  # outside FreeCAD (tests): plain attributes only
            def activeForOp(op):
                return getattr(op, "Active", True)

            def toolControllerForOp(op):
                return getattr(op, "ToolController", None)

        tools: Dict[int, str] = {}
        operations = getattr(getattr(job, "Operations", None), "Group", None) or []
        for op in operations:
            if not activeForOp(op):
                continue
            tc = toolControllerForOp(op)
            number = getattr(tc, "ToolNumber", None)
            if number is not None:
                label = str(getattr(tc, "Label", "")).replace("TC: ", "").strip()
                tools.setdefault(int(number), label or f"T{number}")
        return list(tools.items())

    def _collect_tools(self, postables):
        """Walk the postable list and gather tool definitions for M4000.

        Returns an ordered dict of tool_number -> {name, radius, flutes,
        flute_length, rpm}. flutes and flute_length are None when the tool bit's
        shape lacks them or they are left at 0 (drills have no flute length).
        rpm is the spindle speed of the tool's first tool controller.
        """
        tools: Dict[int, Dict[str, Any]] = {}

        for _section_name, sublist in postables:
            for item in sublist:
                if item.item_type != "tool_controller":
                    continue

                number = item.data.get("tool_number")
                if number is None:
                    continue

                tc = item.source
                tool = getattr(tc, "Tool", None)
                if tool is None:
                    continue

                radius = float(tool.Diameter.getValueAs("mm")) / 2.0
                name = item.label.replace("TC: ", "").strip()

                if number in tools and tools[number]["name"] != name:
                    raise ValueError(
                        f"Duplicate tool index {number} with different descriptions"
                    )

                first = tools.get(number)
                tools[number] = {
                    "name": name,
                    "radius": radius,
                    "flutes": self._tool_flutes(tool),
                    "flute_length": self._tool_flute_length_mm(tool),
                    "rpm": first["rpm"] if first else float(getattr(tc, "SpindleSpeed", 0) or 0),
                }

        return tools

    def _collect_used_wcs(self, postables):
        """Collect the WCS offsets referenced by fixture items, in first-use order."""
        used: List[int] = []

        for _section_name, sublist in postables:
            for item in sublist:
                if item.item_type != "fixture" or not item.path:
                    continue
                for cmd in item.path.Commands:
                    offset = WCS_OFFSETS.get(cmd.Name)
                    if offset is not None and offset not in used:
                        used.append(offset)

        return used

    def _expand_prefix(self, postables):
        """Prepend nxt job setup ahead of the standard preamble.

        The base class emits SAFETYBLOCK, header, PREAMBLE, units and PRE_JOB.
        We build the job-dependent nxt block (version check, tool table, setup
        probing, VSSC) and prepend it to PREAMBLE so ordering is preserved.
        """
        # The legacy post iterated Path.Command.Parameters directly, which
        # FreeCAD stores alphabetically. Verified against legacy output:
        #   G3 F1096 I-8.839 J8.839 X141.5 Y-51 Z-0.6
        #   G83 F99 Q4.05 R3 Z-43.468
        # The base default is X,Y,Z,A,B,C,F,I,J,K,R,Q,P,S,T, which reorders
        # every motion line. Set here rather than in init_values() because
        # apply_configuration_bundle() resets self.values wholesale in Stage 0.
        self.values["PARAMETER_ORDER"] = [
            "A", "B", "C", "F", "H", "I", "J", "K", "L",
            "P", "Q", "R", "S", "T", "X", "Y", "Z",
        ]

        self._used_wcs = self._collect_used_wcs(postables)
        self._check_tool_numbers(postables)
        self._check_rotary_feed_modes(postables)
        self._reverse_rotary_surface(postables)

        lines: List[str] = []

        lines.append("(WARNING: generated for a specific RRF/nxt configuration.)")
        lines.append("(That firmware implements safety checks and spindle controls this)")
        lines.append("(G-code assumes exist. DO NOT run on a machine without them.)")

        if self.values.get("VERSION_CHECK"):
            version = str(self.values.get("NXT_VERSION", RELEASE.VERSION))
            if "%%" in version:
                raise ValueError(
                    "nxt_version is still the build placeholder "
                    f"({version!r}). Set it in the machine definition to the "
                    "nxt version installed in firmware."
                )
            version = rrf_safe_string(version)
            lines.append("(Check nxt version matches post-processor version)")
            lines.append(f'{MCODES.VERSION_CHECK} V"{version}"')

        if self.values.get("OUTPUT_TOOLS"):
            tools = self._collect_tools(postables)
            if tools:
                lines.append("(Pass tool details to firmware)")
                for number, tool in tools.items():
                    name = rrf_safe_string(tool["name"][:32])
                    words = [f'{MCODES.ADD_TOOL} P{int(number)} R{fmt_mm(tool["radius"])}']
                    # F/L feed the DWC status panel. M4000 keeps any stored
                    # value when a word is omitted, so leave out what FreeCAD lacks.
                    if tool["flutes"] is not None:
                        words.append(f'F{tool["flutes"]}')
                    if tool["flute_length"] is not None:
                        words.append(f'L{fmt_mm(tool["flute_length"])}')
                    words.append(f'S"{name}"')
                    lines.append(" ".join(words))

        if self.values.get("OUTPUT_JOB_SETUP"):
            if self.values.get("HOME_BEFORE_START"):
                lines.append("(Home before start)")
                lines.append(GCODES.HOME)

            lines.append("(Probe reference surface if necessary)")
            lines.append(GCODES.PROBE_REFERENCE_SURFACE)

            probe_mode = self.values.get("PROBE_MODE", PROBE.ON_CHANGE)
            lines.append(f"(WCS Probing Mode: {probe_mode})")

            if probe_mode == PROBE.AT_START:
                for wcs in self._used_wcs:
                    lines.append(f"(Probe origin and save in WCS {wcs})")
                    lines.append(f"{GCODES.PROBE_OPERATOR} W{wcs}")

        if self.values.get("VSSC"):
            period = int(self.values.get("VSSC_PERIOD", 4000))
            variance = int(self.values.get("VSSC_VARIANCE", 200))
            lines.append("(Enable Variable Spindle Speed Control)")
            lines.append(f"{MCODES.VSSC_ENABLE} P{period} V{variance}")

        # Start each export with a fresh output-file name sequence, see
        # _mqtt_output_filename(). Validates the MQTT settings when enabled.
        self._mqtt_filenames = None
        mqtt = self._mqtt_settings()
        if mqtt:
            lines.extend(mqtt_connect_lines(*mqtt))
            lines.extend(self._mqtt_tooldef_lines(mqtt[0], postables))
            self._mqtt_tool_names = {
                number: mqtt_tool_name(label)
                for number, label in self._tool_labels(postables).items()
            }

        nxt_block = "\n".join(lines)

        existing = self.values.get("PREAMBLE") or ""
        self.values["PREAMBLE"] = f"{nxt_block}\n{existing}" if existing else nxt_block

        # Trailing block, appended after the configured postamble so the order
        # matches the legacy post: coolant off, park, VSSC off, coolant off, spindle off.
        tail: List[str] = []

        # Bring the rotary back to zero once the configured postamble has parked
        # (G27 raises Z away from the work first), so the next program starts from
        # a known pose. This mirrors the Fusion post, which also resets the rotary
        # only after the park. Nothing else in this post moves a rotary axis: the
        # base class emits the positioning moves from the machine's solved angles.
        rotary = sorted(getattr(self._machine, "rotary_axes", {}) or {}) if self._machine else []
        if rotary:
            tail.append("(Reset rotary axes to zero)")
            tail.append("G0 " + " ".join(f"{axis}0" for axis in rotary))

        if self.values.get("VSSC"):
            tail.append("(Disable Variable Spindle Speed Control)")
            tail.append(MCODES.VSSC_DISABLE)
        tail.append("(Double-check coolant is off!)")
        tail.append("M9")
        tail.append("(Double-check spindle is stopped!)")
        tail.append(f"M5{SPINDLE_WAIT_SUFFIX}")

        existing_post = self.values.get("POSTAMBLE") or ""
        tail_block = "\n".join(tail)
        self.values["POSTAMBLE"] = (
            f"{existing_post}\n{tail_block}" if existing_post else tail_block
        )

        super()._expand_prefix(postables)

    # ------------------------------------------------------------------
    # Expansion-stage hooks
    # ------------------------------------------------------------------

    @staticmethod
    def _delay_leading_z(commands):
        """Defer a leading Z-only move until after the first XY move.

        FreeCAD emits the approach as "G0 Z5" then "G0 X.. Y..". After a tool
        change nxt has parked, so the machine sits high and over the
        toolsetter. Descending to clearance *before* traversing means the
        descent happens at the park position and the traverse then happens at
        clearance height -- straight through whatever is between, the toolsetter
        included.

        Reordering to XY first keeps the traverse at the (high, safe) park
        height and descends only once above the target. This is the legacy
        post's delayed_z / xy_seen behaviour, reset per operation.

        Only pure-Z moves are deferred; anything carrying X or Y is left alone.
        The legacy version deferred any move whose Z changed, which would also
        swallow a combined XYZ move. Any move still held at the end of the item
        is flushed rather than dropped.
        """
        result = []
        held = []
        xy_seen = False

        for command in commands:
            if command.Name not in MOVE_COMMANDS:
                result.append(command)
                continue

            params = command.Parameters
            has_xy = "X" in params or "Y" in params
            has_z = "Z" in params

            if not xy_seen:
                if has_xy:
                    xy_seen = True
                    result.append(command)
                elif has_z:
                    held.append(command)
                else:
                    result.append(command)
                continue

            # Flush before the next move, not immediately after the XY, so any
            # coolant-on between them still precedes the descent.
            if held:
                result.extend(held)
                held = []
            result.append(command)

        result.extend(held)
        return result

    def _expand_xy_before_z(self, postables):
        """Reorder each operation's approach so the Z descent follows the XY move.

        Runs in the expansion stage, before _optimize_duplicates_doubles(), so
        the axis-word deduplication that follows sees the final command order.

        The base implementation only decomposes a *combined* XYZ move into XY
        then Z, and only for the first move after a tool change. FreeCAD emits
        the approach as two separate moves ("G0 Z5" then "G0 X.. Y.."), which
        that pass leaves untouched, so the deferral here is still needed. It is
        also applied whether or not xy_before_z_after_tool_change is set: the
        base method is gated on that flag internally, this is not.
        """
        super()._expand_xy_before_z(postables)

        for _, sublist in postables:
            for item in sublist:
                if getattr(item, "item_type", None) != "operation":
                    continue
                if not item.path or not item.path.Commands:
                    continue
                commands = list(item.path.Commands)
                reordered = self._delay_leading_z(commands)
                if reordered != commands:
                    item.path = Path.Path(reordered)

    def _optimize_duplicates_doubles(self, postables):
        """Deduplicate as the base does, then inject the arc-start restatements.

        Order matters. The injected moves restate the pose the machine is
        already at, so anything that strips unchanged axis words would reduce
        them to a bare "G1", which the base then drops entirely as a move with
        no parameters. Running after the base's pass keeps their axis words:
        modal_axis() never sees them.

        The second suppression pass, in _convert_move() against
        machine_state.previous, is handled in _convert_linear_move().
        """
        super()._optimize_duplicates_doubles(postables)
        self._force_arc_start_after_plane_change(postables)

    def _force_arc_start_after_plane_change(self, postables):
        """Insert an explicit G1 to the arc start after a G17/G18/G19.

        RRF takes an arc's start point from the live machine pose rather than
        from the command, so after a plane change a modal axis word that was
        suppressed as unchanged can leave an out-of-plane axis at a stale
        value, and the arc then starts from the wrong point. Restating the
        in-plane start with a G1 immediately before the first arc pins it.

        This ports the legacy post's onplane() / _forceArcStartPose() pair
        (upstream 32d18b0). Like legacy it restates X and Y only, never Z,
        and it fires once per plane change. The Fusion post restates the two
        in-plane axes instead; see the ARC_START_AXES comment.

        The pose is accumulated rather than read per command, because this runs
        after deduplication: a command carries an axis word only when that axis
        changed, so the last seen value for each axis is the current one.
        """

        def edit(section_name, item, command, section_state):
            state = section_state.setdefault(
                "nxt_arc_start", {"pose": {}, "after_plane_change": False}
            )
            pose = state["pose"]
            name = command.Name

            if name in PLANE_COMMANDS:
                state["after_plane_change"] = True
                return None, None

            injected = None
            if name in ARC_COMMANDS and state["after_plane_change"]:
                state["after_plane_change"] = False
                restated = {
                    axis: pose[axis] for axis in ARC_START_AXES if pose.get(axis) is not None
                }
                if restated:
                    injected = Path.Command(
                        "G1", restated, {ARC_START_ANNOTATION: True}
                    )

            # Track the pose AFTER deciding, so the restated point is the one
            # established by the preceding moves, not this arc's end point.
            for axis, value in command.Parameters.items():
                if axis in ARC_START_AXES or axis == "Z":
                    pose[axis] = value

            if injected is None:
                return None, None

            return -1, [
                Path.Command("(Confirm start before arc after plane change)"),
                injected,
            ]

        self._edit_command_list(postables, edit)

    def _reset_modal_state(self):
        """Force every tracked modal to re-emit on the next command.

        _convert_move() suppresses a parameter when machine_state.previous[p]
        equals it, and addCommand() repopulates `previous` from the live state
        before each conversion. So the only way to defeat the suppression is to
        null the live state; setting `previous` directly is overwritten.

        Nulls the attributes directly rather than calling setState(None) so
        this does not depend on that method existing. Logs loudly if it cannot
        reset -- a silent no-op here looks exactly like the feature working.
        """
        state = getattr(self, "machine_state", None)
        if state is None:
            Path.Log.error(
                "nxt: machine_state unavailable, cannot reset modals. "
                "Retracts may be suppressed as duplicates."
            )
            return

        tracked = getattr(state, "Tracked", None)
        if not tracked:
            Path.Log.error(
                "nxt: machine_state has no Tracked list, cannot reset modals."
            )
            return

        for key in tracked:
            try:
                setattr(state, key, None)
            except Exception as exc:  # noqa: BLE001 - diagnostic only
                Path.Log.error(f"nxt: could not null modal {key}: {exc}")

    def _convert_tool_change(self, command: Path.Command) -> str:
        """Emit a bare T word; nxt services the change in firmware.

        The legacy post suppressed M6 entirely and emitted T<n> on its own line.
        """
        tool = command.Parameters.get("T")
        if tool is None:
            return super()._convert_tool_change(command)

        # Reset modal state so the following M3 S... is not deduplicated away.
        self._reset_modal_state()
        gcode = f"T{int(tool)}"

        mqtt = self._mqtt_settings()
        if mqtt:
            before, after = self._mqtt_tool_change_lines(mqtt[0], int(tool))
            gcode = "\n".join(before + [gcode] + after)
        return gcode

    # ------------------------------------------------------------------
    # MQTT tool telemetry
    # ------------------------------------------------------------------

    def _mqtt_settings(self):
        """(device_id, host, port) when MQTT telemetry is on, otherwise None.

        Raises ValueError when it is on but the device ID or broker host is
        blank, so a misconfigured machine fails when posting rather than at the
        first tool change on the machine.
        """
        if not self.values.get("MQTT_TELEMETRY"):
            return None
        device_id = mqtt_sanitize_segment(self.values.get("MQTT_DEVICE_ID"))
        host = mqtt_sanitize_host(self.values.get("MQTT_BROKER_HOST"))
        if not device_id or not host:
            raise ValueError(
                "MQTT Tool Telemetry is enabled, but MQTT Device ID and MQTT Broker "
                "Host must both be set in the machine definition."
            )
        port = int(self.values.get("MQTT_BROKER_PORT") or 1883)
        return device_id, host, port

    def _convert_start_section(self, section_name, sublist):
        """Reset MQTT event state for each output file and work out its job_file."""
        super()._convert_start_section(section_name, sublist)
        self._inverse_time = False  # each file starts in G94 (the preamble)
        self._restate_feed = False
        self._mqtt_previous_tool = None
        self._mqtt_tool_order = self._section_tool_order(sublist)
        self._mqtt_order_pos = 0
        self._mqtt_ops = self._section_ops(sublist)
        self._mqtt_op_pos = 0
        self._mqtt_motion = None
        self._mqtt_plane = 17
        self._mqtt_pos = {"X": None, "Y": None, "Z": None}
        self._mqtt_pub_zs = []
        if self.values.get("MQTT_TELEMETRY"):
            self._mqtt_job_file = mqtt_job_file_name(
                self.values.get("MQTT_JOB_FILE"),
                self._mqtt_output_filename(section_name),
                self._mqtt_document_filename(),
            )

    @staticmethod
    def _section_tool_order(sublist):
        """Tool numbers in the order this output file changes to them, without repeats in a row.

        Each tool controller in the sublist is a tool change; a repeat of the
        loaded tool changes nothing, so it isn't one.
        """
        order: List[int] = []
        for item in sublist:
            if getattr(item, "item_type", None) != "tool_controller":
                continue
            number = item.data.get("tool_number")
            if number is not None and (not order or order[-1] != int(number)):
                order.append(int(number))
        return order

    def _mqtt_tooldef_lines(self, device_id, postables):
        """Comment and one M118 P6 publish per tool, with its diameter, flutes and rpm.

        A tool whose details the post can't read still publishes its number and name, so
        the broker doesn't keep another job's retained details for that tool number.
        """
        try:
            tools = self._collect_tools(postables)
        except (ValueError, AttributeError) as exc:  # optional telemetry must not stop a post
            Path.Log.warning(f"nxt: no MQTT tool details: {exc}")
            tools = {}
        lines = []
        for number, label in self._tool_labels(postables).items():
            tool = tools.get(number)
            if tool is None:
                lines.append(mqtt_tooldef_publish_line(device_id, number, mqtt_tool_name(label)))
            else:
                lines.append(mqtt_tooldef_publish_line(
                    device_id, number, mqtt_tool_name(tool["name"]), 2 * tool["radius"],
                    tool["flutes"], tool["rpm"],
                ))
        return ["(MQTT: publish the job's tools)"] + lines if lines else []

    @staticmethod
    def _section_ops(sublist):
        """(name, tool number or None) for each operation in this output file, in order."""
        ops = []
        for item in sublist:
            if getattr(item, "item_type", None) != "operation":
                continue
            tc = (getattr(item, "data", None) or {}).get("tool_controller")
            number = getattr(tc, "data", {}).get("tool_number") if tc is not None else None
            ops.append((mqtt_text(NxtMachine._op_label(item), 40),
                        None if number is None else int(number)))
        return ops

    @staticmethod
    def _op_label(item):
        """The operation's label; for a dressup, the label of the operation it wraps.

        A dressup has no tool controller of its own and wraps its Base, as FreeCAD's
        toolControllerForOp() follows it. An operation's own Base is a list of shapes.
        """
        obj = NxtMachine._wrapped_op(getattr(item, "source", None))
        label = getattr(obj, "Label", None) if obj is not None else None
        return str(label) if label else item.label

    @staticmethod
    def _wrapped_op(obj):
        """`obj`, or for a dressup the operation it wraps (None if there is none)."""
        for _ in range(10):  # dressups of dressups, but never a loop
            if obj is None or hasattr(obj, "ToolController"):
                break
            base = getattr(obj, "Base", None)
            obj = None if isinstance(base, (list, tuple)) else base
        return obj

    def _convert_item_commands(self, item, gcode_lines):
        """Publish an MQTT op event before each operation, its cutting heights within it, and an
        end event after the last operation."""
        if getattr(item, "item_type", None) == "str":
            # Literal G-code, such as a macro call, runs with units-per-minute feeds.
            gcode_lines.extend(self._leave_inverse_time())
        mqtt = self._mqtt_settings()
        is_op = getattr(item, "item_type", None) == "operation"
        if mqtt and is_op and self._mqtt_op_pos < len(self._mqtt_ops):
            gcode_lines.extend(self._mqtt_op_lines(mqtt[0]))
        first = len(gcode_lines)
        super()._convert_item_commands(item, gcode_lines)
        if mqtt:  # every item's moves keep the modal Z; only operations publish heights
            if is_op:
                self._mqtt_pub_zs = []
            gcode_lines[first:] = [self._mqtt_z_lines(mqtt[0], chunk, is_op)
                                   for chunk in gcode_lines[first:]]
        if mqtt and is_op and self._mqtt_ops and self._mqtt_op_pos == len(self._mqtt_ops):
            gcode_lines.extend([
                "(MQTT: publish end of file)",
                mqtt_end_publish_line(mqtt[0], len(self._mqtt_ops), self._mqtt_job_file),
            ])
            self._mqtt_op_pos += 1  # only once

    def _mqtt_z_lines(self, device_id, chunk, publish):
        """`chunk` (one or more G-code lines) with a z event before each feed move at a cutting
        height new for this operation, when `publish`. Follows the modal motion, plane and
        position either way."""
        out = []
        pos = self._mqtt_pos
        for line in chunk.split("\n"):
            code = line.split("(", 1)[0].split(";", 1)[0].strip().upper()
            code = MQTT_GCODE_PREFIX.sub("", code)
            if code[:1] and code[0] in MQTT_GCODE_MOVE_LETTERS:
                words = MQTT_GCODE_WORD.findall(code)
                gs = [float(v) for letter, v in words if letter == "G"]
                axes = {letter: float(v) for letter, v in words if letter in "XYZ"}
                if any(g in MQTT_NOT_A_MOVE for g in gs):
                    out.append(line)
                    continue
                if any(g in MQTT_POSITION_UNKNOWN for g in gs):  # not in work coordinates
                    for letter in axes:
                        pos[letter] = None
                    out.append(line)
                    continue
                for g in gs:
                    if g in (0, 1, 2, 3):
                        self._mqtt_motion = int(g)
                    elif g in MQTT_CANNED_CYCLES:
                        self._mqtt_motion = None
                    elif g in (17, 18, 19):
                        self._mqtt_plane = int(g)
                if self._mqtt_motion is not None:
                    cur = pos["Z"]
                    flat = cur is not None and abs(axes.get("Z", cur) - cur) < 1e-6
                    if self._mqtt_motion == 1:  # a cut only if it moves in X or Y
                        cuts = any(a in axes and (pos[a] is None or abs(axes[a] - pos[a]) > 1e-6)
                                   for a in "XY")
                    elif self._mqtt_motion in (2, 3):  # an arc in another plane sweeps through Z
                        cuts = self._mqtt_plane == 17 and any(w[0] in "XYIJR" for w in words)
                    else:
                        cuts = False
                    if (publish and flat and cuts
                            and all(abs(cur - h) >= MQTT_Z_MIN_STEP - 1e-9 for h in self._mqtt_pub_zs)):
                        out.append(mqtt_z_publish_line(device_id, cur))
                        self._mqtt_pub_zs.append(cur)
                    pos.update(axes)
                else:  # a canned cycle: X and Y are each hole, Z is its depth, not a move
                    pos.update({a: v for a, v in axes.items() if a != "Z"})
            out.append(line)
        return "\n".join(out)

    def _mqtt_op_lines(self, device_id):
        """Comment and M118 P6 publish for the operation at _mqtt_op_pos, which then advances."""
        i = self._mqtt_op_pos
        name, tool = self._mqtt_ops[i]
        last = i + 1 >= len(self._mqtt_ops)
        next_name, next_tool = (None, None) if last else self._mqtt_ops[i + 1]
        self._mqtt_op_pos = i + 1
        return [
            "(MQTT: publish operation start)",
            mqtt_op_publish_line(device_id, i + 1, len(self._mqtt_ops), name, tool,
                                 next_name, next_tool, self._mqtt_job_file),
        ]

    def _mqtt_next_tool(self, tool):
        """Next tool after `tool` in this file, None after its last, or MQTT_NEXT_UNKNOWN."""
        try:
            i = self._mqtt_tool_order.index(tool, self._mqtt_order_pos)
        except ValueError:
            return MQTT_NEXT_UNKNOWN
        self._mqtt_order_pos = i + 1
        return self._mqtt_tool_order[i + 1] if i + 1 < len(self._mqtt_tool_order) else None

    def _mqtt_output_filename(self, section_name):
        """Best guess at the path FreeCAD will write this section to, or "".

        The post never sees the real output path: Command.py names the files
        after export2() returns. This mirrors it with the same FilenameGenerator,
        stepped once per section in the same order. The guess is wrong only when
        the output policy renames a file on a clash or asks for a name, which the
        MQTT Job File Name property covers.
        """
        try:
            if self._mqtt_filenames is None:
                from Path.Post.Utils import FilenameGenerator

                generator = FilenameGenerator(
                    job=self._job, file_extension=self.get_file_extension()
                )
                self._mqtt_filenames = (generator, generator.generate_filenames())
            generator, names = self._mqtt_filenames
            generator.set_subpartname("" if section_name == "allitems" else section_name)
            return next(names)
        except Exception as exc:  # noqa: BLE001 - fall back to the document name
            Path.Log.debug(f"nxt: could not predict the output file name: {exc}")
            return ""

    def _mqtt_document_filename(self):
        """The document label with the output extension, or "" without a document."""
        label = getattr(getattr(self._job, "Document", None), "Label", "")
        return f"{label}.{self.get_file_extension()}" if label else ""

    def _mqtt_tool_change_lines(self, device_id, tool):
        """(lines before the T word, lines after it) for a change to `tool`; ([], []) for no change.

        Before: M400 and the "load" event, so it arrives when the machine stops for the
        change. After: "start" or "change", once the tool is in. RRF ignores selecting
        the tool that is already active, so a repeated T (two tool controllers with the
        same number) publishes nothing.
        """
        previous = self._mqtt_previous_tool
        if previous == tool:
            return [], []
        self._mqtt_previous_tool = tool
        event = "start" if previous is None else "change"
        name = self._mqtt_tool_names.get(tool, "")
        next_tool = self._mqtt_next_tool(tool)
        next_name = self._mqtt_tool_names.get(next_tool, "") if isinstance(next_tool, int) else ""
        before = [
            "(MQTT: publish the tool to load)",
            "M400",
            mqtt_tool_publish_line(device_id, "load", tool, previous, self._mqtt_job_file, name),
        ]
        after = [
            "(MQTT: publish tool change)",
            mqtt_tool_publish_line(
                device_id, event, tool, previous, self._mqtt_job_file, name, next_tool, next_name,
            ),
        ]
        return before, after

    def _convert_spindle_command(self, command: Path.Command) -> str:
        """Append the .9 wait suffix so RRF blocks until the spindle is at speed."""
        name = command.Name

        if name in SPINDLE_START:
            base = name.replace("M0", "M").rstrip()
            rpm = command.Parameters.get("S")
            suffixed = f"{base}{SPINDLE_WAIT_SUFFIX}"
            if rpm is not None:
                return f"{suffixed} S{int(rpm)}"
            return suffixed

        if name in SPINDLE_STOP:
            return f"M5{SPINDLE_WAIT_SUFFIX}"

        return super()._convert_spindle_command(command)

    def _convert_dwell(self, command: Path.Command) -> str:
        """Emit a dwell as G4 S, in seconds.

        FreeCAD's G4 P is in seconds, as in LinuxCNC. Translated G82 cycles and
        the toolhead_wait and coolant_delay pauses all use it. RRF reads G4 P as
        whole milliseconds, so "G4 P0.5" doesn't dwell at all. RRF rounds G4 S
        down to whole milliseconds, so 3 decimals is enough.
        """
        seconds = command.Parameters.get("P")
        if seconds is None:
            return super()._convert_dwell(command)

        value = f"{seconds:.3f}".rstrip("0").rstrip(".")
        return f"G4 S{value}"

    # ------------------------------------------------------------------
    # Inverse-time feed for continuous rotary moves
    # ------------------------------------------------------------------

    def convert_command_to_gcode(self, command: Path.Command) -> str:
        """Output each run of G1 moves that turn a rotary axis in G93, everything else in G94.

        Comments keep the feed mode. Any other command ends a G93 run: the post switches back
        to G94, and the next feed move restates its F, because RRF keeps no units-per-minute F
        through G93. Literal G-code items end a run too, see _convert_item_commands().
        """
        name = command.Name
        if name.startswith("("):
            return super().convert_command_to_gcode(command)

        self._check_rotary_limits(command)
        inverse = self._inverse_time_feed(command) if name in LINEAR_MOVES else None

        lines = []
        if inverse is not None:
            if not self._inverse_time:
                lines.append(FEED_INVERSE_TIME)
                self._inverse_time = True
            kept = {k: v for k, v in command.Parameters.items() if k != "F"}
            gcode = super().convert_command_to_gcode(Path.Command(name, kept)) or name
            lines.append(f"{gcode}{self.values.get('COMMAND_SPACE', ' ')}F{inverse}")
            return "\n".join(lines)

        lines.extend(self._leave_inverse_time())
        if self._restate_feed and name in FEED_MOVES:
            self._restate_feed = False
            gcode = self._convert_with_feed(command)
        else:
            gcode = super().convert_command_to_gcode(command)
        if not lines:
            return gcode
        return "\n".join(lines + ([gcode] if gcode else []))

    def _leave_inverse_time(self):
        """["G94"] when the output is in G93, and the next feed move then restates F."""
        if not self._inverse_time:
            return []
        self._inverse_time = False
        self._restate_feed = True
        return [FEED_UNITS_PER_MINUTE]

    def _convert_with_feed(self, command):
        """Convert a feed move with its F word, even when F did not change.

        The base drops an unchanged F (in _convert_move() against machine_state.previous on
        26.3rc1 and rc2), so `previous` loses F for the duration of the call, as in
        _convert_linear_move().
        """
        state = getattr(self, "machine_state", None)
        feed = getattr(state, "F", None)
        if "F" in command.Parameters or feed is None:
            return super().convert_command_to_gcode(command)

        params = dict(command.Parameters)
        params["F"] = feed
        restated = Path.Command(command.Name, params, dict(command.Annotations))
        previous = getattr(state, "previous", None)
        if not isinstance(previous, dict):
            return super().convert_command_to_gcode(restated)
        saved = previous.get("F")
        previous["F"] = None
        try:
            return super().convert_command_to_gcode(restated)
        finally:
            previous["F"] = saved

    def _rotary_axis(self, letter):
        """The machine definition's rotary axis `letter`, or None."""
        axes = getattr(self._machine, "rotary_axes", None) or {}
        return axes.get(letter)

    def _check_rotary_limits(self, command):
        """Refuse a move to a rotary angle outside the machine definition's limits.

        RRF stops the job with "target position outside machine limits" at such a move, partway
        through the cut. A Rotary Surface spiral turns A once per Step Over, so a long part can
        reach the Spit Roast's ±3600° within one operation.
        """
        if command.Name not in MOVE_COMMANDS:
            return
        for letter in ROTARY_WORDS:
            value = command.Parameters.get(letter)
            axis = self._rotary_axis(letter) if value is not None else None
            if axis is None:
                continue
            low, high = float(axis.min_limit), float(axis.max_limit)
            if not low - ROTARY_LIMIT_TOLERANCE <= value <= high + ROTARY_LIMIT_TOLERANCE:
                raise ValueError(
                    f"{command.Name} {letter}{value:g} is outside the {letter} limits of the "
                    f"machine definition ({low:g} to {high:g}), and RRF would stop the job "
                    "there. Reduce how far the operation turns, for example with a larger "
                    "Step Over or by splitting it, or set the limits to match M208."
                )

    def _inverse_time_feed(self, command):
        """The G93 F word value for a G1 that turns a rotary axis, None for any other G1.

        Uses the tool tip's path over the part (rotary_tip_path()) and the move's F as the
        tool-tip feed. machine_state already holds this move's end, and `previous` its start.
        """
        state = getattr(self, "machine_state", None)
        previous = getattr(state, "previous", None)
        rotary = [w for w in ROTARY_WORDS if w in command.Parameters]
        if not rotary:
            return None
        if not isinstance(previous, dict):
            raise ValueError(
                "nxt: machine_state is unavailable, so the inverse-time feed of a rotary "
                "move can't be worked out."
            )
        turning = [w for w in rotary if previous.get(w) != getattr(state, w, None)]
        if not turning:
            return None
        if len(turning) > 1:
            raise ValueError(
                f"nxt drives one rotary axis, but a G1 turns {' and '.join(turning)} together."
            )

        letter = turning[0]
        axis = self._rotary_axis(letter)
        if axis is None:
            raise ValueError(
                f"A G1 turns {letter}, which is not a rotary axis of the machine definition."
            )
        wrap = getattr(axis, "wrap_strategy", "unwound")
        wrap = getattr(wrap, "value", wrap)
        if wrap != "unwound":
            raise ValueError(
                f"The {letter} axis wrap strategy is '{wrap}'. RRF turns {letter} the long way "
                "round when its angle wraps, so continuous rotary moves can't be posted. Set "
                "the wrap strategy to Unwound in the Machine Editor."
            )

        start = [previous.get(w) for w in LINEAR_WORDS + (letter,)]
        end = [getattr(state, w, None) for w in LINEAR_WORDS + (letter,)]
        if None in start or None in end:
            raise ValueError(
                f"A G1 turns {letter} from a position the post doesn't know, so its "
                "inverse-time feed can't be worked out. Move to a known X, Y, Z and "
                f"{letter} before the first rotary feed move."
            )
        feed = getattr(state, "F", None)
        if not feed:
            raise ValueError(f"A G1 that turns {letter} has no feed rate.")

        v = axis.rotation_vector
        length = rotary_tip_path(start[:3], end[:3], end[3] - start[3], (v.x, v.y, v.z))
        # machine_state holds FreeCAD's internal mm/s.
        return inverse_time_word(feed * 60.0, length)

    def _convert_rapid_move(self, command: Path.Command) -> str:
        """Drop F from G0. Rapids run at machine limits under nxt.

        The base class checks F_FOR_RAPID_MOVES inside the `elif` of the
        duplicate-parameter test, so with output.duplicates.parameters = false
        that branch never runs and "G0 Z5 F0" leaks through.
        """
        if "F" in command.Parameters:
            trimmed = {k: v for k, v in command.Parameters.items() if k != "F"}
            command = Path.Command(command.Name, trimmed)

        gcode = super()._convert_rapid_move(command)

        # Drop a rapid whose axis words were all removed as unchanged. The base
        # class has this guard for GCODE_MOVE_LINE/ARC/DWELL but not for rapids,
        # so a bare "G0" no-op leaks through.
        if isinstance(gcode, str) and len(gcode.split()) == 1:
            return None

        return gcode

    def _convert_linear_move(self, command: Path.Command) -> str:
        """Emit an injected arc-start G1 in full, not as a no-op.

        _convert_move() drops a parameter whose value matches
        machine_state.previous, and the whole line once nothing is left. An
        arc-start restatement is by definition the position the machine is
        already at, so left alone it would be suppressed away completely --
        which is the bug it exists to prevent.

        `previous` is a plain dict rebuilt by MachineState.addCommand() before
        each conversion, so blanking the two axes for the duration of this call
        is enough; it is restored anyway on the next command.
        """
        if not command.Annotations.get(ARC_START_ANNOTATION):
            return super()._convert_linear_move(command)

        previous = getattr(getattr(self, "machine_state", None), "previous", None)
        if not isinstance(previous, dict):
            Path.Log.error(
                "nxt: machine_state.previous unavailable, arc start may be "
                "suppressed. Check the first arc after each plane change."
            )
            return super()._convert_linear_move(command)

        saved = {axis: previous[axis] for axis in ARC_START_AXES if axis in previous}
        previous.update(dict.fromkeys(saved, None))
        try:
            return super()._convert_linear_move(command)
        finally:
            previous.update(saved)

    def _convert_arc_move(self, command: Path.Command) -> str:
        """Drop zero-valued I/J/K from arcs.

        The legacy post marked the arc offsets Control.NONZERO, so a zero
        offset was omitted entirely -- "G3 J-12.5 X-12.5 Y0" with no I. The
        base class emits every parameter present, producing a spurious K0 on
        every G17-plane arc.
        """
        zeros = [k for k in ("I", "J", "K") if command.Parameters.get(k) == 0]
        if zeros:
            kept = {k: v for k, v in command.Parameters.items() if k not in zeros}
            command = Path.Command(command.Name, kept)

        return super()._convert_arc_move(command)

    def _convert_modal_command(self, command: Path.Command) -> str:
        """Drop canned-cycle mode commands, matching the legacy post.

        FreeCAD brackets each drill cycle with G98 (return to initial Z) and
        G80 (cancel cycle). Legacy nxt output contains none of the three;
        without this the machine post emits one of each per drill operation.
        See UNSUPPORTED_MODAL for why these are dropped even though nxt
        implements them.
        """
        if command.Name in UNSUPPORTED_MODAL:
            return None

        gcode = super()._convert_modal_command(command)

        # Label the plane change the way the legacy post does. The matching
        # G1 that restates the arc start is injected later, in
        # _force_arc_start_after_plane_change().
        if command.Name in PLANE_COMMANDS and gcode:
            name = PLANE_NAMES.get(command.Name, "?")
            return "(Switch to {} plane for arc moves)\n{}".format(name, gcode)

        return gcode

    def _convert_coolant_command(self, command: Path.Command) -> str:
        """Prefix coolant M-codes with the legacy post's descriptive comment.

        FreeCAD 26.3 inserts bare M7/M8/M9 into the operation Path itself
        (Path/Op/Base.py, around the first and last GCODE_MOVE), so there is
        nothing to emit here -- only to label, matching legacy output:

            (Coolant on: Mist)
            M7
        """
        label = COOLANT_LABELS.get(command.Name)
        gcode = super()._convert_coolant_command(command)

        if label is None or not gcode:
            return gcode

        return f"({label})\n{gcode}"

    def _convert_fixture(self, command: Path.Command) -> str:
        """Park before a WCS change, then optionally probe and enable rotation comp."""
        offset = WCS_OFFSETS.get(command.Name)
        if offset is None:
            return super()._convert_fixture(command)

        lines: List[str] = []

        if self._active_wcs:
            lines.append("(Park ready for WCS change)")
            lines.append(GCODES.PARK)

        lines.append(f"(Switch to WCS {offset})")
        lines.append(command.Name)

        self._active_wcs = True

        if self.values.get("PROBE_MODE") == PROBE.ON_CHANGE:
            lines.append("(Probe origin in current WCS)")
            lines.append(GCODES.PROBE_OPERATOR)

        lines.append("(Enable rotation compensation if necessary)")
        lines.append(MCODES.ENABLE_ROTATION_COMPENSATION)

        # Modal state is meaningless across a park/probe cycle.
        self._reset_modal_state()

        return "\n".join(lines)

    # ------------------------------------------------------------------
    # Sanity checks
    # ------------------------------------------------------------------

    def get_sanity_checks(self, job):
        """Warn about configurations nxt cannot service safely.

        Squawks must be dicts in CAMSanity format, built with _create_squawk().
        Sanity.get_all_squawks() filters the returned list with s["squawkType"],
        so a plain string raises TypeError there -- and DlgPostProcess catches
        that exception and falls back to an empty list, which means one
        malformed squawk silently suppresses *every* warning for the job,
        upstream's included, and the dialog reports "No issues found".
        """
        issues = super().get_sanity_checks(job)

        # Posting refuses these too (_check_tool_numbers); warning here shows it
        # before the operator presses Post.
        message = nxt_tool_number_message(self._job_tool_numbers(job))
        if message:
            issues.append(self._create_squawk("WARNING", message))

        operations = getattr(getattr(job, "Operations", None), "Group", None) or []
        active = [op for op in operations if getattr(op, "Active", True)]
        for op in active:
            message = rotary_feed_mode_problem(op)
            if message:
                issues.append(self._create_squawk("WARNING", message))
        if REVERSE_ROTARY_SURFACE and any(is_rotary_surface(op) for op in active):
            issues.append(
                self._create_squawk(
                    "NOTE",
                    translate(
                        "CAM",
                        "Rotary Surface: the post reverses the rotary angles so the "
                        "operation turns the same way as indexed operations (FreeCAD "
                        "issue 34792). If your FreeCAD build has that issue fixed, the "
                        "part will come out mirrored: update the post first.",
                    ),
                )
            )

        machine = self._machine
        if machine is None:
            return issues

        if machine.rotary_axes:
            # Compared by value rather than importing RotationStrategy, which only
            # exists on builds from 2026.10.01 onward.
            strategy = getattr(machine.kinematics, "rotation_strategy", None)
            if getattr(strategy, "value", "none") == "none":
                issues.append(
                    self._create_squawk(
                        "WARNING",
                        translate(
                            "CAM",
                            "The machine has rotary axes but declares no rotation "
                            "strategy, so an operation on a tilted work plane cannot "
                            "be posted. Set it to DWO in the Machine Editor.",
                        ),
                    )
                )
            for letter, axis in sorted(machine.rotary_axes.items()):
                wrap = getattr(axis, "wrap_strategy", "unwound")
                wrap = getattr(wrap, "value", wrap)
                if wrap != "unwound":
                    issues.append(
                        self._create_squawk(
                            "WARNING",
                            translate(
                                "CAM",
                                "The {} axis wrap strategy is '{}'. RRF turns the axis the "
                                "long way round when its angle wraps, so continuous rotary "
                                "moves will not post. Set it to Unwound in the Machine Editor.",
                            ).format(letter, wrap),
                        )
                    )
            issues.append(
                self._create_squawk(
                    "NOTE",
                    translate(
                        "CAM",
                        "Work zero must sit on the rotary centreline: nothing applies a "
                        "pivot offset, and the inverse-time (G93) feeds of continuous "
                        "rotary moves are worked out from it.",
                    ),
                )
            )

        if len(machine.toolheads) > 1:
            issues.append(
                self._create_squawk(
                    "WARNING",
                    translate("CAM", "nxt supports a single spindle only."),
                )
            )

        if not self.values.get("VERSION_CHECK"):
            # NOTE rather than WARNING: this is an explicit opt-out and does not
            # make the G-code wrong, so it should not colour the tab red on
            # every post for someone who turned it off deliberately.
            issues.append(
                self._create_squawk(
                    "NOTE",
                    translate(
                        "CAM",
                        "Version checking is disabled. G-code may not match the "
                        "nxt version installed in firmware.",
                    ),
                )
            )

        return issues

    @property
    def tooltip(self):
        return """
        nxt post processor (machine flow).

        Targets RepRapFirmware running nxt. Tool changes, WCS probing
        and tool length setting are delegated to firmware macros. Requires a
        machine definition; output options are configured there rather than
        through command-line arguments.
        """

    @property
    def units(self):
        return self._units


# PostProcessorFactory.get_post_processor() resolves the class as
# postname.title(), where postname is the filename minus "_post.py".
# So "nxt_machine" -> "Nxt_Machine". The name must match
# exactly or the factory raises AttributeError, silently falls back to
# WrapperPost, and fails with "The script does not have an 'export' function".
Nxt_Machine = NxtMachine
