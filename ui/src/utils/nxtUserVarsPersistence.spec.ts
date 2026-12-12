/**
 * Unit tests for nxtUserVarsPersistence (run via ui/scripts/run-user-vars-persistence-tests.mjs).
 */
import {
  applySingletonDefaults,
  buildInitialConfigDraft,
  buildNxtUserVarsGcode,
  carryCalibrationFromOm,
  emptyConfigDraft,
  liveProbeGeometryPresent,
  probeGeometryChanged,
  readConfigBool,
  readConfigDeflectionXY,
  readConfigVector,
  runNxtUserVarsPersistenceSelfTest,
  snapshotConfigFromOm
} from './nxtUserVarsPersistence'
import { liveDeflectionBasis } from './nxtCalibrationMath'

export function runAllNxtUserVarsPersistenceTests(): void {
  runNxtUserVarsPersistenceSelfTest()

  const emptyGcode = buildNxtUserVarsGcode(emptyConfigDraft())
  if (emptyGcode.includes('nxtProbeInnerSampleCount')) {
    throw new Error('nxt-user-vars.g must not include probe repeatability keys')
  }
  if (!emptyGcode.includes('set global.nxtProbeToolID = 49')) {
    throw new Error('nxt-user-vars.g should persist nxtProbeToolID = 49')
  }
  if (!emptyGcode.includes('set global.nxtProbeDeflection = null')) {
    throw new Error('empty draft should persist nxtProbeDeflection as null')
  }
  if (emptyGcode.includes('set global.nxtProbeVirtualTsZ')) {
    throw new Error('empty draft must omit null nxtProbeVirtualTsZ')
  }

  const virtFromSetter = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtToolSetterPos: [10, 20, -5.5]
  })
  if (!virtFromSetter.includes('set global.nxtProbeVirtualTsZ = -5.5')) {
    throw new Error('buildNxtUserVarsGcode should persist mill virtual from setter Z')
  }
  const virtExplicit = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtToolSetterPos: [10, 20, -5.5],
    nxtProbeVirtualTsZ: -4.1
  })
  if (!virtExplicit.includes('set global.nxtProbeVirtualTsZ = -4.1')) {
    throw new Error('explicit nxtProbeVirtualTsZ should win over setter Z')
  }

  const snapVirt = snapshotConfigFromOm({ nxtProbeVirtualTsZ: -12 })
  if (snapVirt.nxtProbeVirtualTsZ !== -12) {
    throw new Error('snapshotConfigFromOm should read nxtProbeVirtualTsZ')
  }
  if (emptyGcode.includes('set global.nxtTouchProbeID = null')) {
    throw new Error('empty draft must omit null nxtTouchProbeID')
  }
  if (emptyGcode.includes('set global.nxtToolSetterID = null')) {
    throw new Error('empty draft must omit null nxtToolSetterID')
  }
  if (emptyGcode.includes('set global.nxtSpindleAccelSec = null')) {
    throw new Error('empty draft must omit null nxtSpindleAccelSec')
  }
  if (emptyGcode.includes('set global.nxtSpindleDecelSec = null')) {
    throw new Error('empty draft must omit null nxtSpindleDecelSec')
  }
  if (emptyGcode.includes('nxtSpindleType')) {
    throw new Error('empty draft must omit nxtSpindleType (leave the machine spindle config)')
  }
  const fwdRev = buildNxtUserVarsGcode({ ...emptyConfigDraft(), nxtSpindleType: 1 })
  if (!fwdRev.includes('    global nxtSpindleType = 1') || !fwdRev.includes('    set global.nxtSpindleType = 1')) {
    throw new Error('buildNxtUserVarsGcode should declare-or-set nxtSpindleType when chosen')
  }
  const enaDir = buildNxtUserVarsGcode({ ...emptyConfigDraft(), nxtSpindleType: 0 })
  if (!enaDir.includes('    set global.nxtSpindleType = 0')) {
    throw new Error('buildNxtUserVarsGcode should keep an explicit enable + direction (0)')
  }
  if (buildNxtUserVarsGcode({ ...emptyConfigDraft(), nxtSpindleType: 2 }).includes('nxtSpindleType')) {
    throw new Error('buildNxtUserVarsGcode must omit an out-of-range nxtSpindleType')
  }
  if (snapshotConfigFromOm({ nxtSpindleType: 1 }).nxtSpindleType !== 1 || snapshotConfigFromOm({}).nxtSpindleType !== null) {
    throw new Error('snapshotConfigFromOm should read nxtSpindleType (null when missing)')
  }
  const withAccel = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtSpindleAccelSec: 2.5,
    nxtSpindleDecelSec: 3
  })
  if (!withAccel.includes('set global.nxtSpindleAccelSec = 2.5')) {
    throw new Error('buildNxtUserVarsGcode should persist nxtSpindleAccelSec when set')
  }
  if (!withAccel.includes('set global.nxtSpindleDecelSec = 3')) {
    throw new Error('buildNxtUserVarsGcode should persist nxtSpindleDecelSec when set')
  }
  if (emptyGcode.includes('nxtCalSteps') || emptyGcode.includes('nxtCalBacklash')) {
    throw new Error('empty draft must omit nxtCalSteps / nxtCalBacklash (OM size)')
  }
  const calGcode = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtCalBacklash: [0.07, null, null, null]
  })
  if (
    !calGcode.includes('    global nxtCalBacklash = {0.07, null, null, null}') ||
    !calGcode.includes('    set global.nxtCalBacklash = {0.07, null, null, null}')
  ) {
    throw new Error('buildNxtUserVarsGcode should declare-or-set nxtCalBacklash when set')
  }
  if (calGcode.includes('nxtCalSteps')) {
    throw new Error('buildNxtUserVarsGcode must omit an unset nxtCalSteps')
  }
  const calSnap = snapshotConfigFromOm({ nxtCalSteps: [799.35, null, null, null] })
  if (JSON.stringify(calSnap.nxtCalSteps) !== '[799.35,null,null,null]' || calSnap.nxtCalBacklash !== null) {
    throw new Error('snapshotConfigFromOm should read nxtCalSteps with null axes kept null')
  }
  const staleCfg = { ...emptyConfigDraft(), nxtCalSteps: null }
  carryCalibrationFromOm(staleCfg, { nxtCalSteps: [800.1, null, null, null], nxtCalBacklash: [0.04, 0, null, null] })
  if (
    JSON.stringify(staleCfg.nxtCalSteps) !== '[800.1,null,null,null]' ||
    JSON.stringify(staleCfg.nxtCalBacklash) !== '[0.04,0,null,null]'
  ) {
    throw new Error('carryCalibrationFromOm should take the live nxtCal* vectors')
  }
  if (!emptyGcode.includes('set global.nxtRGBType = 1')) {
    throw new Error('empty draft should persist nxtRGBType = 1 (RGB)')
  }
  if (!emptyGcode.includes('set global.nxtRGBOrder = 5')) {
    throw new Error('empty draft should persist nxtRGBOrder = 5 (GRB)')
  }
  if (!emptyGcode.includes('set global.nxtToolSetterV2 = false')) {
    throw new Error('empty draft should persist nxtToolSetterV2 = false')
  }
  if (!emptyGcode.includes('set global.nxtToolSetterRefDir = 0')) {
    throw new Error('empty draft should persist nxtToolSetterRefDir = 0 (+X)')
  }

  const rgbLegacy = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtRGBType: 3,
    nxtRGBOrder: 2
  })
  if (!rgbLegacy.includes('set global.nxtRGBType = 2')) {
    throw new Error('legacy nxtRGBType 3 must normalize to 2 (RGBW)')
  }
  if (!rgbLegacy.includes('set global.nxtRGBOrder = 2')) {
    throw new Error('buildNxtUserVarsGcode should persist nxtRGBOrder')
  }

  const snapRgb = snapshotConfigFromOm({ nxtRGBType: 3, nxtRGBOrder: 4 })
  if (snapRgb.nxtRGBType !== 2 || snapRgb.nxtRGBOrder !== 4) {
    throw new Error('snapshotConfigFromOm should normalize type 3→2 and keep order')
  }

  const withIds = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtTouchProbeID: 0,
    nxtToolSetterID: 1
  })
  if (!withIds.includes('set global.nxtTouchProbeID = 0')) {
    throw new Error('buildNxtUserVarsGcode should persist nxtTouchProbeID 0')
  }
  if (!withIds.includes('set global.nxtToolSetterID = 1')) {
    throw new Error('buildNxtUserVarsGcode should persist nxtToolSetterID 1')
  }

  if (!readConfigBool(1) || !readConfigBool(true)) {
    throw new Error('readConfigBool should accept 1 and true')
  }

  const vec = readConfigVector(new Map([[0, 1], [1, 2], [2, 3]]))
  if (!vec || vec.join(',') !== '1,2,3') {
    throw new Error('readConfigVector Map normalization failed')
  }

  const deflScalar = readConfigDeflectionXY(0.025)
  if (!deflScalar || deflScalar.join(',') !== '0.025,0.025,0') {
    throw new Error('readConfigDeflectionXY scalar normalize failed (Z must be 0)')
  }
  const deflVecXY = readConfigDeflectionXY({ 0: 0.01, 1: 0.02 })
  if (!deflVecXY || deflVecXY.join(',') !== '0.01,0.02,0') {
    throw new Error('readConfigDeflectionXY legacy XY→XYZ (Z=0) failed')
  }
  const deflVecXYZ = readConfigDeflectionXY({ 0: 0.01, 1: 0.02, 2: 0.03 })
  if (!deflVecXYZ || deflVecXYZ.join(',') !== '0.01,0.02,0') {
    throw new Error('readConfigDeflectionXY XYZ vector must force Z=0')
  }

  const snap = snapshotConfigFromOm({
    nxtFeatureTouchProbe: 1,
    nxtSpindleID: 0,
    nxtToolSetterPos: { 0: 10, 1: 20, 2: -5 },
    nxtProbeDeflection: { 0: 0.01, 1: 0.02, 2: 0.03 }
  })
  if (!snap.nxtFeatureTouchProbe || snap.nxtSpindleID !== 0) {
    throw new Error('snapshotConfigFromOm failed')
  }
  if (!snap.nxtProbeDeflection || snap.nxtProbeDeflection.join(',') !== '0.01,0.02,0') {
    throw new Error('snapshotConfigFromOm deflection XYZ failed (Z must be 0)')
  }

  const deflGcode = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtProbeDeflection: [0.01, 0.02, 0.03]
  })
  if (!deflGcode.includes('set global.nxtProbeDeflection = {0.01, 0.02, 0}')) {
    throw new Error('buildNxtUserVarsGcode should persist deflection with Z=0')
  }

  const singleton = emptyConfigDraft()
  applySingletonDefaults(singleton, { spindles: [{ id: 0 }], probes: [] })
  if (singleton.nxtSpindleID !== 0) {
    throw new Error('applySingletonDefaults should pick sole spindle')
  }

  const dual = emptyConfigDraft()
  applySingletonDefaults(dual, {
    spindles: [],
    probes: [
      { id: 0, type: 5 },
      { id: 1, type: 8 }
    ]
  })
  if (dual.nxtTouchProbeID !== 0 || dual.nxtToolSetterID !== 1) {
    throw new Error('applySingletonDefaults: null + OM [0,1] → touch 0, setter 1')
  }

  const sole = emptyConfigDraft()
  applySingletonDefaults(sole, { spindles: [], probes: [{ id: 3, type: 5 }] })
  if (sole.nxtTouchProbeID !== 3 || sole.nxtToolSetterID !== null) {
    throw new Error('applySingletonDefaults: single probe → only touch filled')
  }

  const keepZero = buildInitialConfigDraft(
    { nxtTouchProbeID: 0, nxtToolSetterID: 1 },
    { spindles: [], probes: [{ id: 0, type: 5 }, { id: 1, type: 8 }] }
  )
  if (keepZero.nxtTouchProbeID !== 0 || keepZero.nxtToolSetterID !== 1) {
    throw new Error('buildInitialConfigDraft must not clear probe role IDs 0/1')
  }

  const fromMos = buildInitialConfigDraft(
    { mosSID: 0, mosTPID: 1, mosFeatTouchProbe: true, mosTPD: { 0: 0.03, 1: 0.04 } },
    { spindles: [{ id: 0 }], probes: [{ id: 1, type: 5 }] }
  )
  if (fromMos.nxtSpindleID !== 0 || fromMos.nxtTouchProbeID !== 1 || !fromMos.nxtFeatureTouchProbe) {
    throw new Error('buildInitialConfigDraft MOS mapping failed')
  }
  if (!fromMos.nxtProbeDeflection || fromMos.nxtProbeDeflection.join(',') !== '0.03,0.04,0') {
    throw new Error('buildInitialConfigDraft MOS deflection mapping failed (Z must be 0)')
  }

  const emptyLive = emptyConfigDraft()
  const withGeom = {
    ...emptyConfigDraft(),
    nxtDeltaMachine: -6,
    nxtToolSetterPos: [10, 20, -5]
  }
  if (liveProbeGeometryPresent(emptyLive)) {
    throw new Error('empty live OM must not look like probe geometry is present')
  }
  if (probeGeometryChanged(emptyLive, withGeom)) {
    throw new Error('missing live OM geometry is not a Save change')
  }
  if (!probeGeometryChanged(withGeom, { ...withGeom, nxtDeltaMachine: -5 })) {
    throw new Error('delta change vs present live OM must be a geometry Save')
  }

  runEnclosureFanTests()
  runDeflectionBasisTests()
}

/**
 * #22: the steps/mm and backlash the deflection was measured with, and the block's measured
 * sizes. Declared in nxt-vars.g; written to user-vars only when set (OM size).
 */
function runDeflectionBasisTests(): void {
  const empty = buildNxtUserVarsGcode(emptyConfigDraft())
  if (empty.includes('nxtProbeDeflectionBasis') || empty.includes('nxtCalBlockMm')) {
    throw new Error('empty draft must omit nxtProbeDeflectionBasis and nxtCalBlockMm')
  }

  const withBasis = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtProbeDeflection: [0.071, 0.064, 0],
    nxtProbeDeflectionBasis: [800.12, 799.5, 0.05, 0.04]
  })
  if (
    !withBasis.includes('    global nxtProbeDeflectionBasis = {800.12, 799.5, 0.05, 0.04}') ||
    !withBasis.includes('    set global.nxtProbeDeflectionBasis = {800.12, 799.5, 0.05, 0.04}')
  ) {
    throw new Error('buildNxtUserVarsGcode should declare-or-set nxtProbeDeflectionBasis with the deflection')
  }
  if (withBasis.indexOf('nxtProbeDeflectionBasis') < withBasis.indexOf('set global.nxtProbeDeflection =')) {
    throw new Error('the basis belongs after the deflection it describes')
  }

  const basisNoDefl = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtProbeDeflection: null,
    nxtProbeDeflectionBasis: [800, 800, 0, 0]
  })
  if (basisNoDefl.includes('nxtProbeDeflectionBasis')) {
    throw new Error('a basis without a deflection must not be saved')
  }

  const blockMm = buildNxtUserVarsGcode({ ...emptyConfigDraft(), nxtCalBlockMm: [25.401, 50.799, 76.203] })
  if (
    !blockMm.includes('    global nxtCalBlockMm = {25.401, 50.799, 76.203}') ||
    !blockMm.includes('    set global.nxtCalBlockMm = {25.401, 50.799, 76.203}')
  ) {
    throw new Error('buildNxtUserVarsGcode should declare-or-set nxtCalBlockMm when set')
  }

  const snap = snapshotConfigFromOm({
    nxtProbeDeflection: [0.07, 0.06, 0],
    nxtProbeDeflectionBasis: { 0: 800, 1: 799.5, 2: 0.05, 3: 0.04 },
    nxtCalBlockMm: [25.4, 50.8, 76.2]
  })
  if (JSON.stringify(snap.nxtProbeDeflectionBasis) !== '[800,799.5,0.05,0.04]') {
    throw new Error('snapshotConfigFromOm should read nxtProbeDeflectionBasis')
  }
  if (JSON.stringify(snap.nxtCalBlockMm) !== '[25.4,50.8,76.2]') {
    throw new Error('snapshotConfigFromOm should read nxtCalBlockMm')
  }
  const bad = snapshotConfigFromOm({
    nxtProbeDeflectionBasis: [800, null, 0.05, 0.04],
    nxtCalBlockMm: [25.4, 0, 76.2]
  })
  if (bad.nxtProbeDeflectionBasis !== null || bad.nxtCalBlockMm !== null) {
    throw new Error('a basis with a missing value, or a block size <= 0, must read as null')
  }

  // Configuration has no fields for them: its Save carries them from the OM.
  const carry = { ...emptyConfigDraft() }
  carryCalibrationFromOm(carry, {
    nxtProbeDeflectionBasis: [800, 800, 0.03, 0.02],
    nxtCalBlockMm: [25.4, 50.8, 76.2]
  })
  if (
    JSON.stringify(carry.nxtProbeDeflectionBasis) !== '[800,800,0.03,0.02]' ||
    JSON.stringify(carry.nxtCalBlockMm) !== '[25.4,50.8,76.2]'
  ) {
    throw new Error('carryCalibrationFromOm should take the live basis and block sizes')
  }

  // A deflection from MillenniumOS was measured on another setup: no basis.
  const fromMos = buildInitialConfigDraft(
    { mosTPD: [0.03, 0.04], nxtProbeDeflectionBasis: [800, 800, 0, 0] },
    { spindles: [], probes: [] }
  )
  if (fromMos.nxtProbeDeflection == null || fromMos.nxtProbeDeflectionBasis !== null) {
    throw new Error('a deflection imported from MillenniumOS must clear the basis')
  }
  const keepOwn = buildInitialConfigDraft(
    { mosTPD: [0.03, 0.04], nxtProbeDeflection: [0.07, 0.06, 0], nxtProbeDeflectionBasis: [800, 800, 0, 0] },
    { spindles: [], probes: [] }
  )
  if (JSON.stringify(keepOwn.nxtProbeDeflectionBasis) !== '[800,800,0,0]') {
    throw new Error('the basis stays when the deflection is nxt\'s own (the import fills only unset fields)')
  }

  // A typed deflection records the live steps/mm and backlash as its basis.
  const live = liveDeflectionBasis([
    { stepsPerMm: 800.25, backlash: 0.051 },
    { stepsPerMm: 799.75, backlash: 0.042 },
    { stepsPerMm: 400, backlash: 0 }
  ])
  if (!live || JSON.stringify([live.stepsX, live.stepsY, live.backlashX, live.backlashY]) !== '[800.25,799.75,0.051,0.042]') {
    throw new Error('liveDeflectionBasis should read X and Y steps/mm and backlash from move.axes')
  }
  if (liveDeflectionBasis([{ stepsPerMm: 800, backlash: 0 }]) !== null || liveDeflectionBasis(undefined) !== null) {
    throw new Error('liveDeflectionBasis needs X and Y')
  }
}

/** Enclosure fans (#30): declared on use, intake only with extraction, power clamped 0–100. */
function runEnclosureFanTests(): void {
  const empty = buildNxtUserVarsGcode(emptyConfigDraft())
  if (empty.includes('nxtExtract') || empty.includes('nxtIntake')) {
    throw new Error('no extraction fan: user-vars must not declare any enclosure fan global')
  }

  const intakeOnly = buildNxtUserVarsGcode({ ...emptyConfigDraft(), nxtIntakeFanID: 2 })
  if (intakeOnly.includes('nxtIntake') || intakeOnly.includes('nxtExtract')) {
    throw new Error('an intake fan without an extraction fan must not be persisted')
  }

  const extractOnly = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtExtractFanID: 0,
    nxtExtractFanPower: 80,
    nxtExtractRunOnSec: 45
  })
  for (const want of [
    'global nxtExtractFanID = 0',
    'set global.nxtExtractFanID = 0',
    'set global.nxtExtractFanPower = 80',
    'set global.nxtExtractLeadSec = 0',
    'set global.nxtExtractRunOnSec = 45',
    'if { !exists(global.nxtExtractOffAt) }\n    global nxtExtractOffAt = 0'
  ]) {
    if (!extractOnly.includes(want)) {
      throw new Error(`extraction fan user-vars should include: ${want}`)
    }
  }
  if (extractOnly.includes('set global.nxtExtractOffAt')) {
    throw new Error('nxtExtractOffAt must be declare-only (re-running user-vars must not cancel a run-on)')
  }
  if (extractOnly.includes('nxtIntake')) {
    throw new Error('no intake fan set: user-vars must not declare intake globals')
  }

  const both = buildNxtUserVarsGcode({
    ...emptyConfigDraft(),
    nxtExtractFanID: 0,
    nxtIntakeFanID: 2,
    nxtIntakeFanPower: 150
  })
  if (!both.includes('set global.nxtIntakeFanID = 2') || !both.includes('set global.nxtIntakeFanPower = 100')) {
    throw new Error('intake fan should persist with its power clamped to 100')
  }

  const samePin = buildNxtUserVarsGcode({ ...emptyConfigDraft(), nxtExtractFanID: 0, nxtIntakeFanID: 0 })
  if (samePin.includes('nxtIntakeFanID')) {
    throw new Error('an intake fan on the extraction fan pin must not be persisted')
  }

  const snap = snapshotConfigFromOm({ nxtExtractFanID: 0, nxtExtractFanPower: 55 })
  if (
    snap.nxtExtractFanID !== 0 ||
    snap.nxtExtractFanPower !== 55 ||
    snap.nxtIntakeFanID !== null ||
    snap.nxtIntakeFanPower !== 100 ||
    snap.nxtExtractLeadSec !== 0 ||
    snap.nxtExtractRunOnSec !== 30
  ) {
    throw new Error('snapshotConfigFromOm should read enclosure fans and default the missing settings')
  }
}
