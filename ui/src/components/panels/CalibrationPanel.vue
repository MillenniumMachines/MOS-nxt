<template>
  <v-card variant="outlined">
    <v-card-title class="d-flex align-center flex-wrap ga-2">
      <v-icon class="mr-1">mdi-ruler-square</v-icon>
      {{ t('caption') }}
      <v-spacer />
      <span v-if="notSavedItems.length" class="text-caption text-warning">
        {{ t('notSaved', { list: notSavedItems.join(', ') }) }}
      </span>
      <v-btn
        size="small"
        color="primary"
        variant="flat"
        :loading="saving"
        :disabled="uiFrozen || !isConnected || !canSaveCalibration || busy != null"
        @click="saveCalibration"
      >
        {{ t('save') }}
      </v-btn>
    </v-card-title>
    <v-card-text>
      <p class="text-body-2 mb-3">{{ t('intro') }}</p>

      <v-alert v-if="!isConnected" type="warning" density="compact" variant="outlined" class="mb-3">
        {{ t('needConnection') }}
      </v-alert>

      <!-- Machine values, with direct entry -->
      <cal-status-table
        :rows="statusRows"
        :disabled="uiFrozen || !isConnected || busy != null"
        :editing="typedEdit"
        class="mb-2"
        @edit="openTyped"
      />
      <cal-change-card
        v-if="typedEdit != null"
        :title="t('typed.title')"
        :rows="typedRows"
        :warnings="typedWarnings"
        :error="typedError"
        :busy="busy === 'typed'"
        :disabled="typedValue == null"
        class="mb-3"
        @apply="applyTyped"
        @cancel="closeTyped"
      >
        <p class="text-caption mb-2">{{ t('typed.hint') }}</p>
        <v-text-field
          v-model="typedText"
          type="number"
          :step="typedEdit.kind === 'steps' ? '0.01' : '0.001'"
          density="compact"
          variant="outlined"
          :label="t(`typed.${typedEdit.kind}`, { axis: typedEdit.axis })"
          :hint="typedNowHint"
          persistent-hint
          class="mb-2"
          style="max-width: 320px"
        />
      </cal-change-card>

      <div v-if="deflectionSet" class="d-flex align-center flex-wrap ga-2 mb-2 text-caption">
        <span v-if="storedBasis">
          {{
            t('status.basis', {
              sx: fmt(storedBasis.stepsX, 2),
              sy: fmt(storedBasis.stepsY, 2),
              bx: fmt(storedBasis.backlashX, 3),
              by: fmt(storedBasis.backlashY, 3)
            })
          }}
        </span>
        <span v-else>{{ t('status.basisNotRecorded') }}</span>
        <v-chip
          v-if="storedBasis"
          size="x-small"
          variant="tonal"
          :color="basisState === 'stale' ? 'error' : 'success'"
        >
          {{ basisState === 'stale' ? t('status.basisStale') : t('status.basisCurrent') }}
        </v-chip>
      </div>
      <v-alert v-if="basisState === 'stale'" type="warning" density="compact" variant="tonal" class="mb-3">
        {{ t('status.outOfDate') }} {{ t('status.outOfDateMore') }}
      </v-alert>

      <v-alert
        v-if="touchProbeReady && !probeToolLoaded"
        type="info"
        density="compact"
        variant="outlined"
        class="mb-3"
      >
        <div class="d-flex flex-wrap align-center justify-space-between ga-2">
          <span>{{ t('probeNotInstalled', [probeToolLabel]) }}</span>
          <v-btn
            size="small"
            color="primary"
            :loading="probeLoadBusy"
            :disabled="uiFrozen || !isConnected || probeLoadBusy || !canEnableProbeFromPhase0"
            @click="parkAndLoadProbe"
          >
            {{ t('enableProbe') }}
          </v-btn>
        </div>
      </v-alert>

      <v-expansion-panels v-model="session.openStep" variant="accordion" class="mb-2">
        <!-- 0. Setup (#131's checks, unchanged) -->
        <v-expansion-panel value="0">
          <v-expansion-panel-title>
            <span class="mr-2">{{ t('step0.title') }}</span>
            <v-chip size="x-small" variant="tonal" :color="stepChip('0').color">{{ stepChip('0').text }}</v-chip>
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <p v-if="!showProbeSetupReadiness" class="text-caption mb-0">{{ t('step0.nothing') }}</p>
            <template v-else>
              <p v-if="needsProbeDatumSetup" class="text-caption text-medium-emphasis mb-3">{{ phase0HintText }}</p>
              <p v-else class="text-caption text-medium-emphasis mb-3">{{ t('readyHint') }}</p>
              <div class="mb-3">
                <div class="text-caption font-weight-medium mb-1">{{ t('readyListTitle') }}</div>
                <v-list density="compact" class="py-0 bg-transparent">
                  <v-list-item
                    v-for="row in probeSetupReadinessRows"
                    :key="row.id"
                    class="px-0 min-height-0"
                    density="compact"
                  >
                    <template #prepend>
                      <v-icon
                        size="small"
                        :color="row.ok ? 'success' : row.severity === 'error' ? 'error' : 'warning'"
                        class="mr-2"
                      >
                        {{ row.ok ? 'mdi-check-circle' : row.severity === 'error' ? 'mdi-close-circle' : 'mdi-alert' }}
                      </v-icon>
                    </template>
                    <v-list-item-title class="text-caption text-wrap">{{ row.label }}</v-list-item-title>
                  </v-list-item>
                </v-list>
              </div>
              <div v-if="needsProbeDatumSetup" class="d-flex flex-wrap ga-2 mb-3">
                <v-chip size="small" :color="toolSetterPosSet ? 'success' : 'warning'" variant="outlined">
                  {{ t('chipToolSetter') }}: {{ toolSetterPosDisplay }}
                </v-chip>
                <v-chip v-if="toolSetterV2" size="small" color="info" variant="outlined">
                  {{ t('chipRefSide') }}: {{ toolSetterRefSideDisplay }}
                </v-chip>
                <v-chip v-if="toolSetterV2 && toolSetterRefPadPreview" size="small" color="info" variant="tonal">
                  {{ toolSetterRefPadPreview }}
                </v-chip>
                <v-chip size="small" :color="touchProbeRefPosSet ? 'success' : 'warning'" variant="outlined">
                  {{ t('chipRefPos') }}: {{ touchProbeRefPosDisplay }}
                </v-chip>
                <v-chip size="small" :color="deltaMachineSet ? 'success' : 'warning'" variant="outlined">
                  {{ t('chipDelta') }}: {{ deltaMachineDisplay }}
                </v-chip>
              </div>
              <v-row density="compact">
                <v-col cols="12" md="4">
                  <v-btn
                    block
                    color="primary"
                    :disabled="uiFrozen || !isConnected || !canRunM5016"
                    :loading="datumBusy"
                    @click="runDatumSetup"
                  >
                    {{ t('runM5016') }}
                  </v-btn>
                </v-col>
                <v-col cols="12" md="4">
                  <v-btn
                    block
                    color="secondary"
                    variant="outlined"
                    :disabled="uiFrozen || !isConnected || !canEnableProbeFromPhase0"
                    :loading="probeLoadBusy"
                    @click="parkAndLoadProbe"
                  >
                    {{ t('enableProbe') }}
                  </v-btn>
                </v-col>
                <v-col cols="12" md="4">
                  <v-btn
                    block
                    variant="tonal"
                    :disabled="uiFrozen || !isConnected || !deltaMachineSet || busy != null"
                    :loading="saving"
                    @click="saveDatum"
                  >
                    {{ t('saveDatum') }}
                  </v-btn>
                </v-col>
              </v-row>
              <v-alert v-if="!canRunM5016 && isConnected" type="error" density="compact" variant="tonal" class="mt-3 mb-0">
                {{ t('readyBlockM5016') }}
              </v-alert>
              <v-alert
                v-else-if="!canEnableProbeFromPhase0 && isConnected"
                type="warning"
                density="compact"
                variant="tonal"
                class="mt-3 mb-0"
              >
                <div>{{ t('readyBlockEnableProbe') }}</div>
                <ul v-if="enableProbeBlockerLabels.length" class="text-caption mt-2 mb-0 pl-4">
                  <li v-for="(line, i) in enableProbeBlockerLabels" :key="i">{{ line }}</li>
                </ul>
              </v-alert>
              <v-alert v-if="needsProbeDatumSetup" type="warning" density="compact" variant="outlined" class="mt-3 mb-0">
                {{ t('phase0BlocksProbe') }}
              </v-alert>
            </template>
          </v-expansion-panel-text>
        </v-expansion-panel>

        <!-- 1. Backlash with a dial indicator -->
        <v-expansion-panel value="1">
          <v-expansion-panel-title>
            <span class="mr-2">{{ t('backlash.title') }}</span>
            <v-chip size="x-small" variant="tonal" :color="stepChip('1').color">{{ stepChip('1').text }}</v-chip>
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <p class="text-caption mb-2">{{ t('backlash.hint') }}</p>
            <p class="text-caption mb-3">
              {{ session.backlashAxis === 'Z' ? t('backlash.setupZ') : t('backlash.setup') }}
            </p>
            <div class="d-flex flex-wrap align-center ga-4 mb-3">
              <div>
                <div class="text-caption mb-1">{{ t('backlash.axis') }}</div>
                <v-btn-toggle
                  v-model="session.backlashAxis"
                  mandatory
                  density="compact"
                  color="primary"
                  divided
                  :disabled="busy != null"
                >
                  <v-btn value="X">X</v-btn>
                  <v-btn value="Y">Y</v-btn>
                  <v-btn value="Z">Z</v-btn>
                </v-btn-toggle>
              </div>
              <div v-if="session.backlashAxis !== 'Z'">
                <div class="text-caption mb-1">{{ t('backlash.side') }}</div>
                <v-btn-toggle
                  v-model="session.dialSide"
                  mandatory
                  density="compact"
                  color="primary"
                  divided
                  :disabled="busy != null"
                >
                  <v-btn :value="1">{{ t('backlash.sidePlus', { axis: session.backlashAxis }) }}</v-btn>
                  <v-btn :value="-1">{{ t('backlash.sideMinus', { axis: session.backlashAxis }) }}</v-btn>
                </v-btn-toggle>
              </div>
            </div>
            <v-btn
              color="primary"
              class="mb-1"
              :loading="busy === 'backlash'"
              :disabled="!canRunMacro"
              @click="runBacklash(false)"
            >
              {{ t('backlash.run', { axis: session.backlashAxis }) }}
            </v-btn>
            <p class="text-caption text-medium-emphasis mb-3">{{ t('backlash.runHint', { axis: session.backlashAxis }) }}</p>

            <template v-if="backlashResult != null">
              <p class="text-body-2 mb-2">
                {{
                  t('backlash.result', {
                    axis: session.backlashAxis,
                    value: fmt(backlashResult.backlash, 3),
                    pairs: backlashResult.pairs,
                    min: fmt(backlashResult.min, 3),
                    max: fmt(backlashResult.max, 3),
                    now: fmt(liveBacklash[session.backlashAxis], 3)
                  })
                }}
              </p>
              <cal-change-card
                v-if="!backlashApplied"
                :rows="backlashRows"
                :warnings="backlashWarnings"
                :busy="busy === 'apply'"
                :disabled="!canApplyNow"
                class="mb-3"
                @apply="applyBacklashValue(session.backlashAxis, backlashProposed)"
                @cancel="cancelBacklash"
              />
              <v-alert v-else type="success" density="compact" variant="tonal" class="mb-3">
                {{ t('chip.applied') }}: {{ t('card.rowBacklash', { axis: session.backlashAxis }) }}
                {{ fmt(liveBacklash[session.backlashAxis], 3) }} mm
              </v-alert>

              <p class="text-caption mb-2">{{ t('backlash.check') }}</p>
              <v-btn
                variant="outlined"
                color="primary"
                class="mb-2"
                :loading="busy === 'backlashCheck'"
                :disabled="!canRunMacro"
                @click="runBacklash(true)"
              >
                {{ t('backlash.runCheck', { axis: session.backlashAxis }) }}
              </v-btn>
              <template v-if="backlashVerdict != null">
                <v-alert
                  v-if="backlashVerdict.verdict === 'pass'"
                  type="success"
                  density="compact"
                  variant="tonal"
                  class="mb-2"
                >
                  {{
                    t('backlash.checkPass', {
                      avg: fmt(backlashCheckFigs.avg, 3),
                      largest: fmt(backlashCheckFigs.largest, 3)
                    })
                  }}
                </v-alert>
                <v-alert
                  v-else-if="backlashVerdict.verdict === 'unknown'"
                  type="warning"
                  density="compact"
                  variant="tonal"
                  class="mb-2"
                >
                  {{ t('backlash.checkUnknown', { axis: session.backlashAxis }) }}
                </v-alert>
                <v-alert v-else type="warning" density="compact" variant="tonal" class="mb-2">
                  <div class="d-flex flex-wrap align-center justify-space-between ga-2">
                    <span>
                      {{
                        t(backlashVerdict.verdict === 'tooSmall' ? 'backlash.checkTooSmall' : 'backlash.checkTooLarge', {
                          value: fmt(Math.abs(backlashCheckM), 3),
                          proposed: fmt(backlashVerdict.proposed, 3)
                        })
                      }}
                    </span>
                    <v-btn
                      size="small"
                      color="primary"
                      :loading="busy === 'apply'"
                      :disabled="!canApplyNow || backlashVerdict.proposed == null"
                      @click="applyBacklashValue(session.backlashAxis, round(backlashVerdict.proposed ?? 0, 3))"
                    >
                      {{ t('backlash.applyValue', { value: fmt(backlashVerdict.proposed, 3) }) }}
                    </v-btn>
                  </div>
                </v-alert>
              </template>
            </template>
          </v-expansion-panel-text>
        </v-expansion-panel>

        <!-- 2. The 1-2-3 block in two positions -->
        <v-expansion-panel value="2">
          <v-expansion-panel-title>
            <span class="mr-2">{{ t('block.title') }}</span>
            <v-chip size="x-small" variant="tonal" :color="stepChip('2').color">{{ stepChip('2').text }}</v-chip>
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <p class="text-caption mb-3">{{ t('block.hint') }}</p>
            <v-alert v-if="!touchProbeReady" type="info" density="compact" variant="outlined" class="mb-3">
              {{ t('needProbe') }}
            </v-alert>
            <v-row density="compact">
              <v-col v-for="pos in [1, 2]" :key="'pos' + pos" cols="12" md="6">
                <v-card variant="outlined" class="pa-3 h-100">
                  <div class="text-subtitle-2 mb-1">{{ t(`block.pos${pos}Title`) }}</div>
                  <div class="d-flex flex-wrap ga-3">
                    <cal-block-diagram
                      :pos="pos === 1 ? 1 : 2"
                      :label="t(`block.pos${pos}Title`)"
                      :side-note="t('block.sideNote')"
                    />
                    <p class="text-caption flex-1-1" style="min-width: 160px">{{ t(`block.pos${pos}`) }}</p>
                  </div>
                  <div class="d-flex flex-wrap align-center ga-2 mt-2">
                    <v-btn
                      color="primary"
                      size="small"
                      :loading="busy === (pos === 1 ? 'p1' : 'p2')"
                      :disabled="!canProbe || (pos === 2 && session.blockP1 == null)"
                      @click="runBlock(pos === 1 ? 1 : 2)"
                    >
                      {{ t(`block.pos${pos}Button`) }}
                    </v-btn>
                    <template v-if="blockRunFor(pos) != null">
                      <v-chip size="x-small" variant="tonal" color="success">{{ t('chip.measured') }}</v-chip>
                      <span class="text-caption">
                        {{ t('block.sizes', { x: fmt(blockRunFor(pos)!.x, 3), y: fmt(blockRunFor(pos)!.y, 3) }) }}
                      </span>
                    </template>
                  </div>
                </v-card>
              </v-col>
            </v-row>
            <cal-change-card
              v-if="session.blockP1 != null"
              class="mt-3"
              :title="t('block.proposed')"
              tickable
              :rows="blockRows"
              :warnings="blockWarnings"
              :error="blockError"
              :footer="t('block.footer')"
              :apply-label="t('card.applySelected')"
              :busy="busy === 'apply'"
              :disabled="!canApplyNow"
              @toggle="toggleBlockTick"
              @apply="applyBlock"
              @cancel="cancelBlock"
            />
          </v-expansion-panel-text>
        </v-expansion-panel>

        <!-- 3. Z steps/mm -->
        <v-expansion-panel value="3">
          <v-expansion-panel-title>
            <span class="mr-2">{{ t('z.title') }}</span>
            <v-chip size="x-small" variant="tonal" :color="stepChip('3').color">{{ stepChip('3').text }}</v-chip>
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <p class="text-caption mb-2">{{ t('z.hint') }}</p>
            <p class="text-caption text-medium-emphasis mb-3">{{ t('z.probeClear') }}</p>
            <v-alert v-if="!touchProbeReady" type="info" density="compact" variant="outlined" class="mb-3">
              {{ t('needProbe') }}
            </v-alert>
            <v-btn color="primary" class="mb-3" :loading="busy === 'z'" :disabled="!canProbe" @click="runZ">
              {{ t('z.run') }}
            </v-btn>
            <template v-if="session.zMeas != null && zResult != null">
              <p class="text-body-2 mb-2">
                {{ t('z.result', { d: fmt(zTopMinusBed, 3), h: fmt(blockSizes.inch2, 2) }) }}
              </p>
              <cal-change-card
                tickable
                :rows="zRows"
                :warnings="zWarnings"
                :error="zError"
                :apply-label="zSmall ? t('z.applyAnyway') : t('card.apply')"
                :busy="busy === 'apply'"
                :disabled="!canApplyNow"
                @toggle="zTicked = $event.ticked"
                @apply="applyZ"
                @cancel="session.zMeas = null"
              />
            </template>
          </v-expansion-panel-text>
        </v-expansion-panel>

        <!-- 4. Check and save -->
        <v-expansion-panel value="4">
          <v-expansion-panel-title>
            <span class="mr-2">{{ t('check.title') }}</span>
            <v-chip size="x-small" variant="tonal" :color="stepChip('4').color">{{ stepChip('4').text }}</v-chip>
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <ol class="cal-check-list text-body-2">
              <li class="mb-3">
                <p class="mb-1">
                  {{ t('check.recheck', { long: fmt(blockSizes.inch3, 2), short: fmt(blockSizes.inch1, 2) }) }}
                </p>
                <div class="d-flex flex-wrap align-center ga-2">
                  <v-btn size="small" color="primary" :loading="busy === 'check'" :disabled="!canProbe" @click="runCheck('check')">
                    {{ t('check.measure') }}
                  </v-btn>
                  <template v-if="recheck != null && session.blockCheck != null">
                    <span class="text-caption">
                      {{ t('block.sizes', { x: fmt(session.blockCheck.x, 3), y: fmt(session.blockCheck.y, 3) }) }}
                    </span>
                    <v-chip size="x-small" variant="tonal" :color="recheck.ok ? 'success' : 'warning'">
                      {{ recheck.ok ? t('check.passed') : t('chip.toDo') }}
                    </v-chip>
                  </template>
                </div>
                <template v-if="recheck != null && !recheck.ok">
                  <v-alert
                    v-for="off in recheckOff"
                    :key="'off' + off.axis"
                    type="warning"
                    density="compact"
                    variant="tonal"
                    class="mt-2"
                  >
                    {{ t('check.off', { axis: off.axis, d: signed(off.d, 3) }) }}
                  </v-alert>
                </template>
              </li>
              <li class="mb-3">
                <p class="mb-1">{{ t('check.far') }}</p>
                <div class="d-flex flex-wrap align-center ga-2">
                  <v-btn
                    size="small"
                    variant="outlined"
                    color="primary"
                    :loading="busy === 'far'"
                    :disabled="!canProbe || session.blockCheck == null"
                    @click="runCheck('far')"
                  >
                    {{ t('check.measure') }}
                  </v-btn>
                  <span v-if="session.blockCheck == null" class="text-caption text-medium-emphasis">
                    {{ t('check.farNeedsFirst') }}
                  </span>
                  <template v-else-if="far != null">
                    <span class="text-caption">{{ t('check.farResult', { dx: signed(far.dX, 3), dy: signed(far.dY, 3) }) }}</span>
                    <v-chip v-if="far.differs.length === 0" size="x-small" variant="tonal" color="success">
                      {{ t('check.farEven') }}
                    </v-chip>
                  </template>
                </div>
                <template v-if="far != null">
                  <v-alert
                    v-for="axis in far.differs"
                    :key="'far' + axis"
                    type="info"
                    density="compact"
                    variant="tonal"
                    class="mt-2"
                  >
                    {{ t('check.farDiffers', { axis, d: fmt(Math.abs(axis === 'X' ? far.dX : far.dY), 3) }) }}
                  </v-alert>
                </template>
              </li>
              <li class="mb-3">
                <p class="mb-1">{{ t('check.repeat') }}</p>
                <v-btn
                  size="small"
                  variant="outlined"
                  color="primary"
                  :loading="busy === 'm6523'"
                  :disabled="!canProbe"
                  @click="runRepeatability"
                >
                  {{ t('runM6523') }}
                </v-btn>
              </li>
              <li>
                <p class="mb-1">{{ t('check.save') }}</p>
                <ul v-if="notSavedItems.length" class="text-caption mb-2">
                  <li v-for="item in notSavedItems" :key="item">{{ item }}</li>
                </ul>
                <p v-else class="text-caption text-medium-emphasis mb-2">{{ t('check.nothingToSave') }}</p>
                <v-alert v-if="basisState === 'stale'" type="warning" density="compact" variant="tonal" class="mb-2">
                  {{ t('saveBlockedStale') }}
                </v-alert>
                <v-btn
                  color="primary"
                  :loading="saving"
                  :disabled="uiFrozen || !isConnected || !canSaveCalibration || busy != null"
                  @click="saveCalibration"
                >
                  {{ t('save') }}
                </v-btn>
              </li>
            </ol>
          </v-expansion-panel-text>
        </v-expansion-panel>

        <!-- A axis (MosFourthAxis), unchanged -->
        <v-expansion-panel v-if="rotaryAvailable" value="A">
          <v-expansion-panel-title>{{ t('rotarySection') }}</v-expansion-panel-title>
          <v-expansion-panel-text>
            <p class="text-caption text-medium-emphasis mb-3">{{ t('rotaryHint') }}</p>
            <v-row density="compact">
              <v-col cols="12" md="4">
                <v-btn block color="primary" variant="outlined" :disabled="uiFrozen" @click="runRotary(cmdM4912ProbeYFlatness())">
                  {{ t('runM4912') }}
                </v-btn>
              </v-col>
              <v-col cols="12" md="4">
                <v-btn block color="primary" variant="outlined" :disabled="uiFrozen" @click="runRotary(cmdM4910ProbeYCenter())">
                  {{ t('runM4910') }}
                </v-btn>
              </v-col>
              <v-col cols="12" md="4">
                <v-select
                  v-model="session.rotaryWcs"
                  :items="wcsOptions"
                  item-title="text"
                  item-value="value"
                  density="compact"
                  variant="outlined"
                  hide-details
                  :label="t('rotaryWcs')"
                  class="mb-2"
                />
                <v-btn
                  block
                  color="primary"
                  variant="outlined"
                  :disabled="uiFrozen"
                  @click="runRotary(cmdM4807ApplyY0(session.rotaryWcs))"
                >
                  {{ t('runM4807') }}
                </v-btn>
              </v-col>
            </v-row>
            <v-divider class="my-3" />
            <v-row density="compact">
              <v-col cols="6" md="3">
                <v-text-field
                  v-model.number="session.aCommanded"
                  type="number"
                  step="0.001"
                  density="compact"
                  variant="outlined"
                  :label="t('commanded')"
                  hide-details
                />
              </v-col>
              <v-col cols="6" md="3">
                <v-text-field
                  v-model.number="session.aActual"
                  type="number"
                  step="0.001"
                  density="compact"
                  variant="outlined"
                  :label="t('actual')"
                  hide-details
                />
              </v-col>
              <v-col cols="12" md="3" class="d-flex align-center">
                <span class="text-caption">{{ aStepsPreview }}</span>
              </v-col>
              <v-col cols="12" md="3">
                <v-btn block color="primary" :disabled="uiFrozen || aProposed == null" @click="applyASteps">
                  {{ t('applyM4806') }}
                </v-btn>
              </v-col>
            </v-row>
          </v-expansion-panel-text>
        </v-expansion-panel>

        <!-- Advanced: the block's measured sizes -->
        <v-expansion-panel value="adv">
          <v-expansion-panel-title>
            <span class="mr-2">{{ t('advanced.title') }}</span>
            <span class="text-caption text-medium-emphasis">
              {{
                t(blockSizesMeasured ? 'advanced.sizesMeasured' : 'advanced.sizesNominal', {
                  long: fmt(blockSizes.inch3, 3),
                  mid: fmt(blockSizes.inch2, 3),
                  short: fmt(blockSizes.inch1, 3)
                })
              }}
            </span>
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <p class="text-caption mb-3">{{ t('advanced.blockSizes') }}</p>
            <v-row density="compact">
              <v-col v-for="(key, i) in ['inch1', 'inch2', 'inch3']" :key="key" cols="12" sm="4">
                <v-text-field
                  v-model="sizeText[i]"
                  type="number"
                  step="0.001"
                  density="compact"
                  variant="outlined"
                  :label="t(`advanced.${key}`)"
                  hide-details
                />
              </v-col>
            </v-row>
            <v-alert v-if="sizeError" type="error" density="compact" variant="tonal" class="mt-2">{{ sizeError }}</v-alert>
            <div class="d-flex flex-wrap ga-2 mt-3">
              <v-btn
                size="small"
                color="primary"
                :loading="busy === 'sizes'"
                :disabled="!isConnected || busy != null || sizeValues == null"
                @click="applyBlockSizes(sizeValues)"
              >
                {{ t('advanced.apply') }}
              </v-btn>
              <v-btn
                size="small"
                variant="text"
                :disabled="!isConnected || busy != null || !blockSizesMeasured"
                @click="applyBlockSizes(null)"
              >
                {{ t('advanced.nominal') }}
              </v-btn>
            </div>
          </v-expansion-panel-text>
        </v-expansion-panel>
      </v-expansion-panels>

      <v-alert v-if="statusMsg" :type="statusType" density="compact" variant="outlined" class="mt-3">
        {{ statusMsg }}
      </v-alert>
    </v-card-text>
  </v-card>
</template>

<script lang="ts">
import { defineNxtComponent } from '../base/BaseComponent.vue'
import { readFirmwareGlobal } from '../../utils/nxtToolChangerOm'
import {
  roughStepsCorrection,
  NXT_123_BLOCK_MM,
  mergeCalAxisVector,
  formatCalAxisVector,
  formatCalNumberVector,
  customCalPendingKeys,
  readCalAxisVector,
  readBlockSizesMm,
  readDeflectionBasisVector,
  deflectionBasisFromVector,
  deflectionBasisToVector,
  deflectionBasisState,
  liveDeflectionBasis,
  nominalStepsForPlatform,
  blockCalibration,
  zCalibration,
  dialBacklashFromSummary,
  backlashCheckVerdict,
  backlashCheckFigures,
  typedValueChange,
  blockRecheck,
  farCornerVerdict,
  exactStepsPerMm,
  measurementWait,
  appliedCalValues,
  backlashDealtWith,
  type NxtBlockResult,
  type NxtBlockSizes,
  type NxtCalNotice,
  type NxtDeflectionBasis,
  type NxtDialResult,
  type NxtBacklashVerdict,
  type NxtTypedChange,
  type NxtZResult
} from '../../utils/nxtCalibrationMath'
import {
  isRotaryCalibrationAvailable,
  cmdM4806SetSteps,
  cmdM4910ProbeYCenter,
  cmdM4912ProbeYFlatness,
  cmdM4807ApplyY0
} from '../../utils/nxtRotaryCalibration'
import {
  snapshotConfigFromOm,
  readConfigVector,
  readConfigDeflectionXY,
  readConfigNumber,
  readConfigBool,
  isFactoryZeroDeflection,
  formatPersistedNumber,
  type NxtUserConfigDraft
} from '../../utils/nxtUserVarsPersistence'
import {
  computeV2RefPadXY,
  computeV2RefPadZ,
  formatRefDirLabel,
  type NxtOperatorFaceLabels
} from '../../utils/nxtOperatorFaces'
import { persistNxtUserConfig } from '../../utils/nxtUserConfigPersist'
import { ensureSetFirmwareGlobal } from '../../utils/nxtOmEnsureSet'
import {
  blockPosition,
  clearBlockPositions,
  clearSessionAfterSave,
  emptyNxtCalSession,
  macroReplyError,
  parseBacklashMeas,
  parseBlockMeas,
  readNxtCalSession,
  writeNxtCalSession,
  type NxtCalBacklashRun,
  type NxtCalBlockRun,
  type NxtCalLinearAxis,
  type NxtCalSession,
  type NxtCalStep
} from '../../utils/nxtCalSession'
import { enableNxtProbeTool, isNxtProbeToolLoaded, resolveNxtProbeToolId } from '../../utils/nxtEnableProbe'
import { formatToolLabelFromTools } from '../../utils/nxtLoadedToolStatus'
import { assessNxtProbeSetupReadiness, type NxtProbeReadinessItem } from '../../utils/nxtProbeSetupReadiness'
import CalStatusTable, {
  type NxtCalCellKind,
  type NxtCalStatusCell,
  type NxtCalStatusRow
} from './calibration/CalStatusTable.vue'
import CalChangeCard, { type NxtCalChangeRow } from './calibration/CalChangeCard.vue'
import CalBlockDiagram from './calibration/CalBlockDiagram.vue'

type Axis3 = 'X' | 'Y' | 'Z'
type BusyKind =
  | 'backlash'
  | 'backlashCheck'
  | 'p1'
  | 'p2'
  | 'z'
  | 'check'
  | 'far'
  | 'm6523'
  | 'apply'
  | 'typed'
  | 'sizes'
type BlockTickId = 'stepsX' | 'stepsY' | 'dX' | 'dY'

const AXES3: Axis3[] = ['X', 'Y', 'Z']
const AXIS_INDEX: Record<Axis3, number> = { X: 0, Y: 1, Z: 2 }

/** The value open in direct entry. */
type NxtTypedEdit = { kind: NxtCalCellKind; axis: Axis3 }
/** M5014 is always run with 3 pairs (R3); the panel tells the user so. */
const BACKLASH_PAIRS = 3

function round(v: number, decimals: number): number {
  const f = Math.pow(10, decimals)
  return Math.round(v * f) / f
}

export default defineNxtComponent({
  name: 'CalibrationPanel',
  components: { CalStatusTable, CalChangeCard, CalBlockDiagram },
  data() {
    return {
      session: emptyNxtCalSession() as NxtCalSession,
      calSessionHydrating: false,
      calSessionPersistTimer: null as ReturnType<typeof setTimeout> | null,
      saving: false,
      datumBusy: false,
      probeLoadBusy: false,
      busy: null as BusyKind | null,
      statusMsg: '',
      statusType: 'info' as 'info' | 'success' | 'error' | 'warning',
      /** Block result tick boxes; null = the row's default. */
      blockTicks: { stepsX: null, stepsY: null, dX: null, dY: null } as Record<BlockTickId, boolean | null>,
      /** Z result tick box; null = ticked unless under 0.02%. */
      zTicked: null as boolean | null,
      /** Direct entry: the value being typed. */
      typedEdit: null as NxtTypedEdit | null,
      typedText: '' as string,
      /** Advanced: the block sizes being typed {1 in, 2 in, 3 in}. */
      sizeText: ['', '', ''] as string[],
      /** Block sizes changed since the last Save (they're saved with the calibration). */
      blockSizesChanged: false,
      cmdM4912ProbeYFlatness,
      cmdM4910ProbeYCenter,
      cmdM4807ApplyY0
    }
  },
  computed: {
    globalOm(): unknown {
      return this.$store.state.machine.model.global
    },
    axesOm(): Array<{ stepsPerMm?: number; backlash?: number }> {
      const axes = this.$store.state.machine.model.move?.axes
      return Array.isArray(axes) ? (axes as Array<{ stepsPerMm?: number; backlash?: number }>) : []
    },
    liveSteps(): Record<Axis3, number | null> {
      const out = {} as Record<Axis3, number | null>
      for (const a of AXES3) {
        const s = this.axesOm[AXIS_INDEX[a]]?.stepsPerMm
        out[a] = typeof s === 'number' && s > 0 ? s : null
      }
      return out
    },
    liveBacklash(): Record<Axis3, number> {
      const out = {} as Record<Axis3, number>
      for (const a of AXES3) {
        const b = this.axesOm[AXIS_INDEX[a]]?.backlash
        out[a] = typeof b === 'number' && Number.isFinite(b) ? b : 0
      }
      return out
    },
    liveDeflection(): number[] | null {
      return readConfigDeflectionXY(readFirmwareGlobal(this.globalOm, 'nxtProbeDeflection'))
    },
    /**
     * What a live value is compared with to find an M92 / M425 sent by hand: the saved value, else
     * what the machine started with (global.nxtCalAtStart = {steps X, Y, Z, backlash X, Y, Z}).
     */
    calBaseline(): { steps: Partial<Record<Axis3, number>>; backlash: Partial<Record<Axis3, number>> } {
      const raw = readFirmwareGlobal(this.globalOm, 'nxtCalAtStart')
      const start = Array.isArray(raw) && raw.length >= 6 ? raw : null
      const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
      const steps: Partial<Record<Axis3, number>> = {}
      const backlash: Partial<Record<Axis3, number>> = {}
      AXES3.forEach((a: Axis3, i: number) => {
        const s = this.savedCal('Steps', a) ?? num(start?.[i])
        const b = this.savedCal('Backlash', a) ?? num(start?.[3 + i])
        if (s != null) steps[a] = s
        if (b != null) backlash[a] = b
      })
      return { steps, backlash }
    },
    /** Steps/mm applied and not saved: this session's, and any M92 sent by hand (the later one). */
    appliedSteps(): Partial<Record<Axis3 | 'A', number>> {
      return appliedCalValues<Axis3 | 'A'>(this.liveSteps, this.calBaseline.steps, this.session.pendingSteps, 0.005)
    },
    /** Backlash applied and not saved: this session's, and any M425 sent by hand (the later one). */
    appliedBacklash(): Partial<Record<Axis3, number>> {
      return appliedCalValues<Axis3>(this.liveBacklash, this.calBaseline.backlash, this.session.pendingBacklash, 0.0005)
    },
    /** The deflection applied and not saved, while the machine still has it: a restart brings back the saved one. */
    appliedDeflection(): number[] | null {
      const p = this.session.pendingDeflection
      const live = this.liveDeflection
      if (p == null || live == null) return null
      return [0, 1].every((i) => Math.abs((live[i] ?? 0) - p[i]) < 0.0001) ? p : null
    },
    deflectionSet(): boolean {
      const d = this.liveDeflection
      return d != null && !isFactoryZeroDeflection(d)
    },
    storedBasis(): NxtDeflectionBasis | null {
      return deflectionBasisFromVector(readDeflectionBasisVector(readFirmwareGlobal(this.globalOm, 'nxtProbeDeflectionBasis')))
    },
    liveBasis(): NxtDeflectionBasis | null {
      return liveDeflectionBasis(this.axesOm)
    },
    /** The deflection against what it was measured with. */
    basisState(): 'notMeasured' | 'notRecorded' | 'current' | 'stale' {
      if (!this.deflectionSet) return 'notMeasured'
      if (this.liveBasis == null) return 'current'
      return deflectionBasisState(this.storedBasis, this.liveBasis)
    },
    platform(): string | null {
      const p = readFirmwareGlobal(this.globalOm, 'nxtPlatformProfile')
      return typeof p === 'string' ? p : null
    },
    isCustomPlatform(): boolean {
      return this.platform === 'custom'
    },
    nominal(): Record<Axis3, number> | null {
      return nominalStepsForPlatform(this.platform)
    },
    blockSizesMm(): number[] | null {
      return readBlockSizesMm(readFirmwareGlobal(this.globalOm, 'nxtCalBlockMm'))
    },
    blockSizesMeasured(): boolean {
      return this.blockSizesMm != null
    },
    /** The block's sizes in use: measured (Advanced) or nominal. */
    blockSizes(): { inch1: number; inch2: number; inch3: number } {
      const m = this.blockSizesMm
      return m ? { inch1: m[0], inch2: m[1], inch3: m[2] } : { ...NXT_123_BLOCK_MM }
    },
    calSizes(): NxtBlockSizes {
      return { long: this.blockSizes.inch3, short: this.blockSizes.inch1 }
    },

    // --- probe and setup (from #131) ---
    touchProbeReady(): boolean {
      const g = this.globalOm
      return readFirmwareGlobal(g, 'nxtFeatureTouchProbe') === true && typeof readFirmwareGlobal(g, 'nxtTouchProbeID') === 'number'
    },
    probeToolIdResolved(): number {
      return resolveNxtProbeToolId(this.globalOm)
    },
    probeToolLabel(): string {
      const id = this.probeToolIdResolved
      const label = formatToolLabelFromTools(this.$store.state.machine.model.tools, id)
      return label.length > 0 ? label : `T${id}`
    },
    probeToolLoaded(): boolean {
      const cur = this.$store.state.machine.model?.state?.currentTool
      const idx = typeof cur === 'number' ? cur : null
      const toolNumRaw = this.currentTool?.number
      const toolNum = typeof toolNumRaw === 'number' ? toolNumRaw : null
      return isNxtProbeToolLoaded(idx, this.probeToolIdResolved, toolNum)
    },
    toolSetterPosVec(): number[] | null {
      const v = readConfigVector(readFirmwareGlobal(this.globalOm, 'nxtToolSetterPos'))
      return v && v.length >= 3 ? v : null
    },
    touchProbeRefPosVec(): number[] | null {
      const v = readConfigVector(readFirmwareGlobal(this.globalOm, 'nxtTouchProbeRefPos'))
      return v && v.length >= 3 ? v : null
    },
    toolSetterPosSet(): boolean {
      return this.toolSetterPosVec != null
    },
    touchProbeRefPosSet(): boolean {
      return this.touchProbeRefPosVec != null
    },
    deltaMachineSet(): boolean {
      return readConfigNumber(readFirmwareGlobal(this.globalOm, 'nxtDeltaMachine')) != null
    },
    toolSetterV2(): boolean {
      return readConfigBool(readFirmwareGlobal(this.globalOm, 'nxtToolSetterV2'))
    },
    phase0HintText(): string {
      return this.t(this.toolSetterV2 ? 'phase0HintV2' : 'phase0Hint')
    },
    toolSetterPosDisplay(): string {
      const v = this.toolSetterPosVec
      return v ? v.map((n: number) => n.toFixed(3)).join(', ') : '—'
    },
    operatorFaceLabels(): NxtOperatorFaceLabels {
      return {
        left: this.$t('plugins.nxt.panels.operatorFaces.left').toString(),
        right: this.$t('plugins.nxt.panels.operatorFaces.right').toString(),
        front: this.$t('plugins.nxt.panels.operatorFaces.front').toString(),
        back: this.$t('plugins.nxt.panels.operatorFaces.back').toString()
      }
    },
    toolSetterRefSideDisplay(): string {
      const refDir = readConfigNumber(readFirmwareGlobal(this.globalOm, 'nxtToolSetterRefDir'))
      return formatRefDirLabel(refDir, this.operatorFaceLabels)
    },
    toolSetterRefPadPreview(): string {
      if (!this.toolSetterV2) return ''
      const pos = this.toolSetterPosVec
      if (!pos || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) return ''
      const refDir = readConfigNumber(readFirmwareGlobal(this.globalOm, 'nxtToolSetterRefDir'))
      const xy = computeV2RefPadXY(pos[0], pos[1], refDir)
      const zStr = Number.isFinite(pos[2]) ? computeV2RefPadZ(pos[2]).toFixed(3) : '—'
      return this.t('chipRefPadPreview', [xy.x.toFixed(3), xy.y.toFixed(3), zStr])
    },
    touchProbeRefPosDisplay(): string {
      const v = this.touchProbeRefPosVec
      return v ? v.map((n: number) => n.toFixed(3)).join(', ') : '—'
    },
    deltaMachineDisplay(): string {
      const n = readConfigNumber(readFirmwareGlobal(this.globalOm, 'nxtDeltaMachine'))
      return n != null ? n.toFixed(4) : '—'
    },
    probeAndToolsetterConfigured(): boolean {
      const g = this.globalOm
      return (
        readConfigBool(readFirmwareGlobal(g, 'nxtFeatureTouchProbe')) &&
        readConfigBool(readFirmwareGlobal(g, 'nxtFeatureToolSetter')) &&
        readConfigNumber(readFirmwareGlobal(g, 'nxtTouchProbeID')) != null &&
        readConfigNumber(readFirmwareGlobal(g, 'nxtToolSetterID')) != null
      )
    },
    showProbeSetupReadiness(): boolean {
      const g = this.globalOm
      return readConfigBool(readFirmwareGlobal(g, 'nxtFeatureTouchProbe')) || readConfigBool(readFirmwareGlobal(g, 'nxtFeatureToolSetter'))
    },
    probeSetupReadiness(): ReturnType<typeof assessNxtProbeSetupReadiness> {
      const model = this.$store.state.machine.model as {
        sensors?: { probes?: unknown }
        tools?: unknown
        move?: { axes?: unknown }
      }
      return assessNxtProbeSetupReadiness({
        globalOm: this.globalOm,
        probes: model.sensors?.probes,
        tools: model.tools,
        axes: model.move?.axes
      })
    },
    probeSetupReadinessRows(): Array<{ id: string; ok: boolean; severity: string; label: string }> {
      return this.probeSetupReadiness.items.map((it: NxtProbeReadinessItem) => ({
        id: it.id,
        ok: it.ok,
        severity: it.severity,
        label: this.t(it.messageKey)
      }))
    },
    canRunM5016(): boolean {
      return this.isConnected && !this.probeSetupReadiness.blockM5016
    },
    canEnableProbeFromPhase0(): boolean {
      return this.isConnected && !this.probeSetupReadiness.blockEnableProbe
    },
    enableProbeBlockerLabels(): string[] {
      return this.probeSetupReadiness.blockEnableProbeReasons.map((key: string) => this.t(key))
    },
    needsProbeDatumSetup(): boolean {
      if (!this.probeAndToolsetterConfigured) return false
      return !this.touchProbeRefPosSet || !this.deltaMachineSet
    },

    // --- what can run ---
    canRunMacro(): boolean {
      return this.isConnected && !this.uiFrozen && this.busy == null
    },
    /** Steps 2–4: the touch probe on, its datum set and the probe loaded. */
    canProbe(): boolean {
      return this.canRunMacro && this.touchProbeReady && this.probeToolLoaded && !this.needsProbeDatumSetup
    },
    canApplyNow(): boolean {
      return this.isConnected && !this.uiFrozen && (this.busy == null || this.busy === 'apply')
    },

    // --- status table ---
    statusRows(): NxtCalStatusRow[] {
      return AXES3.map((axis: Axis3) => ({
        axis,
        steps: this.stepsCell(axis),
        backlash: this.backlashCell(axis),
        deflection: axis === 'Z' ? null : this.deflectionCell(axis)
      }))
    },
    notSavedItems(): string[] {
      const out: string[] = []
      for (const a of ['X', 'Y', 'Z', 'A'] as const) {
        if (this.appliedSteps[a] != null) out.push(this.t('list.steps', { axis: a }))
      }
      for (const a of AXES3) {
        if (this.appliedBacklash[a] != null) out.push(this.t('list.backlash', { axis: a }))
      }
      if (this.appliedDeflection != null) out.push(this.t('list.deflection'))
      if (this.blockSizesChanged) out.push(this.t('list.blockSizes'))
      return out
    },
    canSaveCalibration(): boolean {
      if (this.touchProbeReady) {
        if (!this.deflectionSet) return false
        if (this.basisState === 'stale') return false
      }
      return true
    },

    // --- direct entry ---
    typedValue(): number | null {
      const s = String(this.typedText ?? '').trim()
      if (s === '') return null
      const n = Number(s)
      return Number.isFinite(n) ? n : null
    },
    typedOld(): number | null {
      const e: NxtTypedEdit | null = this.typedEdit
      if (e == null) return null
      if (e.kind === 'steps') return this.liveSteps[e.axis]
      if (e.kind === 'backlash') return this.liveBacklash[e.axis]
      const d = this.liveDeflection
      return d == null ? null : d[AXIS_INDEX[e.axis]]
    },
    typedChange(): NxtTypedChange | null {
      const e: NxtTypedEdit | null = this.typedEdit
      if (e == null || this.typedValue == null) return null
      const nominal = e.kind === 'steps' ? (this.nominal?.[e.axis] ?? null) : null
      return typedValueChange(e.kind, e.axis, this.typedOld, this.typedValue, nominal)
    },
    typedNowHint(): string {
      const e: NxtTypedEdit | null = this.typedEdit
      if (e == null) return ''
      const now = this.typedOld == null ? '—' : this.fmt(this.typedOld, e.kind === 'steps' ? 2 : 3)
      const nom = e.kind === 'steps' && this.nominal ? `, ${this.t('card.nominal', { value: this.nominal[e.axis] })}` : ''
      return `${this.t('card.colNow')}: ${now}${nom}`
    },
    typedRows(): NxtCalChangeRow[] {
      const e: NxtTypedEdit | null = this.typedEdit
      const c = this.typedChange
      if (e == null || c == null || c.refusal != null || this.typedValue == null) return []
      const label =
        e.kind === 'steps'
          ? this.t('card.rowSteps', { axis: e.axis })
          : e.kind === 'backlash'
            ? this.t('card.rowBacklash', { axis: e.axis })
            : this.t('card.rowDeflection', { axis: e.axis })
      return [
        {
          id: 'typed',
          label,
          now: this.typedOld == null ? '—' : this.fmt(this.typedOld, 3),
          next: this.fmt(this.typedValue, 3),
          change: c.percentChange != null ? this.pct(c.percentChange) : c.delta != null ? this.signed(c.delta, 3) : '',
          note: e.kind === 'steps' && this.nominal ? this.t('card.nominal', { value: this.nominal[e.axis] }) : undefined,
          ticked: true
        }
      ]
    },
    typedError(): string | null {
      const c = this.typedChange
      return c?.refusal ? this.noticeText(c.refusal) : null
    },
    typedWarnings(): string[] {
      const e: NxtTypedEdit | null = this.typedEdit
      const c = this.typedChange
      if (e == null || c == null || c.refusal) return []
      const out = c.warnings.map((n: NxtCalNotice) => this.noticeText(n))
      if (e.kind !== 'deflection' && e.axis !== 'Z' && this.deflectionSet) out.push(this.t('typed.marksStale'))
      if (e.kind === 'deflection') out.push(this.t('typed.recordsBasis'))
      return out
    },

    // --- step 1: backlash ---
    backlashRun(): NxtCalBacklashRun | null {
      return this.session.backlashMeas[this.session.backlashAxis] ?? null
    },
    backlashResult(): NxtDialResult | null {
      const r = this.backlashRun
      return r ? dialBacklashFromSummary(r, false) : null
    },
    /** The proposal, to the 3 decimals RRF reports. */
    backlashProposed(): number {
      return round(this.backlashResult?.backlash ?? 0, 3)
    },
    backlashApplied(): boolean {
      const run = this.backlashRun
      return run != null && backlashDealtWith(this.backlashProposed, run.savedM425, this.liveBacklash[this.session.backlashAxis])
    },
    backlashRows(): NxtCalChangeRow[] {
      if (this.backlashResult == null) return []
      const axis = this.session.backlashAxis
      const now = this.liveBacklash[axis]
      return [
        {
          id: 'backlash',
          label: this.t('card.rowBacklash', { axis }),
          now: `${this.fmt(now, 3)} mm`,
          next: `${this.fmt(this.backlashProposed, 3)} mm`,
          change: this.signed(this.backlashProposed - now, 3),
          ticked: true
        }
      ]
    },
    backlashWarnings(): string[] {
      const r = this.backlashResult
      if (r == null) return []
      const out: string[] = []
      if (r.large) out.push(this.t('notice.backlashLarge'))
      if (r.mixedSign) out.push(this.t('backlash.mixedSign'))
      else if (r.scattered) out.push(this.t('backlash.scattered', { value: this.fmt(r.spread, 3) }))
      return out
    },
    backlashCheckRun(): NxtCalBacklashRun | null {
      return this.session.backlashCheck[this.session.backlashAxis] ?? null
    },
    backlashCheckM(): number {
      return this.backlashCheckRun?.m ?? 0
    },
    backlashCheckFigs(): { avg: number; largest: number } {
      const c = this.backlashCheckRun
      return c ? backlashCheckFigures(c) : { avg: 0, largest: 0 }
    },
    backlashVerdict(): NxtBacklashVerdict | null {
      const run = this.backlashRun
      const check = this.backlashCheckRun
      if (run == null || check == null) return null
      return backlashCheckVerdict(run.m, check.m, check.inEffect)
    },

    // --- step 2: the block ---
    blockResult(): NxtBlockResult | null {
      const p1 = this.session.blockP1
      if (p1 == null) return null
      const p2 = this.session.blockP2
      const t = this.blockTicks
      const opt = (v: boolean | null) => (v == null ? undefined : v)
      return blockCalibration(blockPosition(p1), p2 ? blockPosition(p2) : null, this.calSizes, {
        nominal: this.nominal ? { x: this.nominal.X, y: this.nominal.Y } : null,
        applySteps: { x: opt(t.stepsX), y: opt(t.stepsY) },
        applyDeflection: { x: opt(t.dX), y: opt(t.dY) }
      })
    },
    blockRows(): NxtCalChangeRow[] {
      const r = this.blockResult
      if (r == null || r.refusal != null) return []
      const rows: NxtCalChangeRow[] = []
      for (const [axis, res] of [
        ['X', r.x],
        ['Y', r.y]
      ] as Array<['X' | 'Y', NxtBlockResult['x']]>) {
        if (res == null || res.newSteps == null || res.percentChange == null) continue
        const nom = this.nominal ? this.t('card.nominal', { value: this.nominal[axis] }) : ''
        rows.push({
          id: `steps${axis}`,
          label: this.t('card.rowSteps', { axis }),
          now: this.fmt(res.basisSteps, 3),
          next: this.fmt(res.newSteps, 3),
          change: this.pct(res.percentChange),
          note: res.smallChange ? this.t('notice.smallChange') : nom || undefined,
          ticked: res.applySteps
        })
      }
      for (const [axis, res] of [
        ['X', r.x],
        ['Y', r.y]
      ] as Array<['X' | 'Y', NxtBlockResult['x']]>) {
        if (res == null) continue
        const ticked = this.blockTicks[axis === 'X' ? 'dX' : 'dY'] ?? true
        rows.push({
          id: `d${axis}`,
          label: this.t('card.rowDeflection', { axis }),
          now: `${this.fmt(res.basisD, 3)} mm`,
          next: `${this.fmt(res.newD, 3)} mm`,
          change: this.signed(res.newD - res.basisD, 3),
          note: !r.positionOneOnly && !res.applySteps ? this.t('notice.keepsSteps', { axis }) : undefined,
          ticked
        })
      }
      return rows
    },
    blockError(): string | null {
      const r = this.blockResult
      if (r?.refusal == null || r.refusal.code === 'missingPosition1') return null
      return this.noticeText(r.refusal)
    },
    blockWarnings(): string[] {
      const r = this.blockResult
      if (r == null || r.refusal != null) return []
      const out = r.warnings.map((n: NxtCalNotice) => this.noticeText(n))
      for (const axis of r.deflectionLeftOut) out.push(this.t('notice.deflectionLeftOut', { axis }))
      return out
    },

    // --- step 3: Z ---
    zTopMinusBed(): number {
      const z = this.session.zMeas
      return z && z.top != null && z.bed != null ? z.top - z.bed : 0
    },
    zResult(): NxtZResult | null {
      const z = this.session.zMeas
      if (z == null || z.top == null || z.bed == null) return null
      return zCalibration({ top: z.top, bed: z.bed }, this.blockSizes.inch2, z.stepsZ, this.nominal?.Z ?? null)
    },
    zSmall(): boolean {
      return this.zResult?.smallChange === true
    },
    zRows(): NxtCalChangeRow[] {
      const r = this.zResult
      if (r == null || r.refusal != null || r.newSteps == null || r.percentChange == null) return []
      return [
        {
          id: 'stepsZ',
          label: this.t('card.rowSteps', { axis: 'Z' }),
          now: this.fmt(r.basisSteps, 3),
          next: this.fmt(r.newSteps, 3),
          change: this.pct(r.percentChange),
          note: r.smallChange ? this.t('z.noChange') : this.nominal ? this.t('card.nominal', { value: this.nominal.Z }) : undefined,
          ticked: this.zTicked ?? !r.smallChange
        }
      ]
    },
    zError(): string | null {
      const r = this.zResult
      return r?.refusal ? this.noticeText(r.refusal) : null
    },
    zWarnings(): string[] {
      const r = this.zResult
      return r == null || r.refusal ? [] : r.warnings.map((n: NxtCalNotice) => this.noticeText(n))
    },

    // --- step 4 ---
    recheck(): { dX: number; dY: number; ok: boolean } | null {
      const c = this.session.blockCheck
      return c ? blockRecheck(c, this.calSizes) : null
    },
    recheckOff(): Array<{ axis: 'X' | 'Y'; d: number }> {
      const r = this.recheck
      if (r == null) return []
      const out: Array<{ axis: 'X' | 'Y'; d: number }> = []
      if (Math.abs(r.dX) > 0.01) out.push({ axis: 'X', d: r.dX })
      if (Math.abs(r.dY) > 0.01) out.push({ axis: 'Y', d: r.dY })
      return out
    },
    far(): { dX: number; dY: number; differs: Array<'X' | 'Y'> } | null {
      const c = this.session.blockCheck
      const f = this.session.blockFar
      return c && f ? farCornerVerdict(c, f) : null
    },

    // --- Advanced ---
    sizeValues(): number[] | null {
      const nominal = [NXT_123_BLOCK_MM.inch1, NXT_123_BLOCK_MM.inch2, NXT_123_BLOCK_MM.inch3]
      const vals = this.sizeText.map((s: string) => Number(String(s ?? '').trim()))
      if (this.sizeText.some((s: string) => String(s ?? '').trim() === '')) return null
      if (!vals.every((v: number, i: number) => Number.isFinite(v) && Math.abs(v - nominal[i]) <= 0.5)) return null
      return vals
    },
    sizeError(): string | null {
      if (this.sizeText.every((s: string) => String(s ?? '').trim() === '')) return null
      return this.sizeValues == null ? this.t('advanced.invalid') : null
    },

    // --- A axis (unchanged) ---
    rotaryAvailable(): boolean {
      const model = this.$store.state.machine.model
      return isRotaryCalibrationAvailable({
        modelPlugins: model?.plugins as any,
        settingsPlugins: this.$store.state.settings?.plugins as any,
        axes: model?.move?.axes as any
      })
    },
    aCurrentSteps(): number {
      const r = readFirmwareGlobal(this.globalOm, 'rotaryAStepsPerMm')
      if (typeof r === 'number' && r > 0) return r
      const s = (this.axesOm[3] as { stepsPerMm?: number } | undefined)?.stepsPerMm
      return typeof s === 'number' && s > 0 ? s : 0
    },
    aProposed(): number | null {
      if (this.session.aCommanded == null || this.session.aActual == null) return null
      return roughStepsCorrection(this.aCurrentSteps, this.session.aCommanded, this.session.aActual).result?.newSteps ?? null
    },
    aStepsPreview(): string {
      return this.aProposed == null ? '' : `→ ${this.aProposed.toFixed(4)}`
    },
    wcsOptions(): Array<{ text: string; value: number }> {
      return [
        { text: 'G54', value: 54 },
        { text: 'G55', value: 55 },
        { text: 'G56', value: 56 },
        { text: 'G57', value: 57 },
        { text: 'G58', value: 58 },
        { text: 'G59', value: 59 },
        { text: 'G59.1', value: 591 },
        { text: 'G59.2', value: 592 },
        { text: 'G59.3', value: 593 }
      ]
    }
  },
  watch: {
    session: {
      deep: true,
      handler(this: { calSessionHydrating: boolean; schedulePersistCalSession: () => void }) {
        if (this.calSessionHydrating) return
        this.schedulePersistCalSession()
      }
    },
    'session.blockP1'() {
      this.resetBlockTicks()
    },
    'session.blockP2'() {
      this.resetBlockTicks()
    },
    blockSizesMm: {
      immediate: true,
      handler(this: { sizeText: string[]; blockSizesMm: number[] | null }, v: number[] | null) {
        this.sizeText = v ? v.map((n: number) => String(n)) : ['', '', '']
      }
    }
  },
  mounted() {
    this.hydrateCalSession()
  },
  beforeUnmount() {
    this.flushPersistCalSession()
  },
  methods: {
    t(key: string, params?: Record<string, unknown> | unknown[]): string {
      const k = `plugins.nxt.panels.calibration.${key}`
      return (params == null ? this.$t(k) : this.$t(k, params as any)).toString()
    },
    fmt(v: number | null | undefined, decimals: number): string {
      if (v == null || !Number.isFinite(v)) return '—'
      return v.toFixed(decimals).replace(/^-/, '−')
    },
    signed(v: number, decimals: number): string {
      const s = Math.abs(v).toFixed(decimals)
      return Number(s) === 0 ? s : `${v < 0 ? '−' : '+'}${s}`
    },
    pct(v: number): string {
      return `${this.signed(v, 3)}%`
    },
    round(v: number, decimals: number): number {
      return round(v, decimals)
    },
    show(msg: string, type: 'info' | 'success' | 'error' | 'warning' = 'info') {
      this.statusMsg = msg
      this.statusType = type
      this.$store.dispatch('machine/showMessage', { type, message: msg })
    },
    noticeText(n: NxtCalNotice): string {
      let value: string | number | undefined = n.value
      if (n.value != null) {
        if (n.code === 'kLarge' || n.code === 'kTooLarge') value = this.signed(n.value, 2)
        else if (n.code === 'deflectionNegative' || n.code === 'deflectionLarge') value = this.fmt(n.value, 3)
      }
      return this.t(`notice.${n.code}`, { axis: n.axis ?? '', value: value ?? '' })
    },
    stepChip(step: NxtCalStep): { text: string; color: string } {
      const s = this.session
      switch (step) {
        case '0':
          if (!this.showProbeSetupReadiness) return { text: this.t('chip.done'), color: 'grey' }
          return this.needsProbeDatumSetup || (this.touchProbeReady && !this.probeToolLoaded)
            ? { text: this.t('chip.toDo'), color: 'warning' }
            : { text: this.t('chip.done'), color: 'success' }
        case '1':
          if (AXES3.some((a: Axis3) => this.appliedBacklash[a] != null)) return { text: this.t('chip.applied'), color: 'warning' }
          if (Object.keys(s.backlashMeas).length) return { text: this.t('chip.measured'), color: 'info' }
          return { text: this.t('chip.optional'), color: 'grey' }
        case '2':
          if (s.blockP1 != null) return { text: this.t('chip.measured'), color: 'info' }
          if (this.appliedDeflection != null) return { text: this.t('chip.applied'), color: 'warning' }
          return this.deflectionSet && this.basisState !== 'stale'
            ? { text: this.t('chip.done'), color: 'success' }
            : { text: this.t('chip.toDo'), color: 'warning' }
        case '3':
          if (this.appliedSteps.Z != null) return { text: this.t('chip.applied'), color: 'warning' }
          if (s.zMeas != null) return { text: this.t('chip.measured'), color: 'info' }
          return { text: this.t('chip.optional'), color: 'grey' }
        case '4':
          if (this.notSavedItems.length) return { text: this.t('chip.notSaved'), color: 'warning' }
          return { text: this.t('chip.saved'), color: 'grey' }
        default:
          return { text: '', color: 'grey' }
      }
    },
    blockRunFor(pos: number): NxtCalBlockRun | null {
      return pos === 1 ? this.session.blockP1 : this.session.blockP2
    },
    savedCal(kind: 'Steps' | 'Backlash', axis: Axis3): number | null {
      if (this.isCustomPlatform) return readConfigNumber(readFirmwareGlobal(this.globalOm, `nxtCustom${axis}${kind}`))
      const vec = readCalAxisVector(readFirmwareGlobal(this.globalOm, kind === 'Steps' ? 'nxtCalSteps' : 'nxtCalBacklash'))
      return vec?.[AXIS_INDEX[axis]] ?? null
    },
    stepsCell(axis: Axis3): NxtCalStatusCell {
      const v = this.liveSteps[axis]
      const saved = this.savedCal('Steps', axis)
      const state =
        this.appliedSteps[axis] != null
          ? 'applied'
          : saved != null && v != null && Math.abs(saved - v) <= 0.005
            ? 'saved'
            : 'config'
      return {
        text: this.fmt(v, 2),
        sub: this.nominal ? this.t('status.nominal', { value: this.nominal[axis] }) : undefined,
        state,
        editable: v != null
      }
    },
    backlashCell(axis: Axis3): NxtCalStatusCell {
      const v = this.liveBacklash[axis]
      const saved = this.savedCal('Backlash', axis)
      const state =
        this.appliedBacklash[axis] != null
          ? 'applied'
          : saved != null && Math.abs(saved - v) <= 0.0005
            ? 'saved'
            : 'config'
      return { text: `${this.fmt(v, 3)} mm`, state, editable: true }
    },
    deflectionCell(axis: 'X' | 'Y'): NxtCalStatusCell {
      const d = this.liveDeflection
      const v = d == null ? null : d[AXIS_INDEX[axis]]
      let state: NxtCalStatusCell['state']
      if (!this.deflectionSet) state = 'notMeasured'
      else if (this.basisState === 'stale') state = 'stale'
      else if (this.appliedDeflection != null) state = 'applied'
      else state = 'saved'
      return { text: v == null ? '—' : `${this.fmt(v, 3)} mm`, state, editable: true }
    },

    // --- session ---
    schedulePersistCalSession() {
      if (this.calSessionHydrating) return
      if (this.calSessionPersistTimer != null) clearTimeout(this.calSessionPersistTimer)
      this.calSessionPersistTimer = setTimeout(() => {
        this.calSessionPersistTimer = null
        this.flushPersistCalSession()
      }, 250)
    },
    flushPersistCalSession() {
      if (this.calSessionPersistTimer != null) {
        clearTimeout(this.calSessionPersistTimer)
        this.calSessionPersistTimer = null
      }
      if (this.calSessionHydrating) return
      try {
        writeNxtCalSession(this.session)
      } catch {
        /* settings store may be unavailable during teardown */
      }
    },
    hydrateCalSession() {
      this.calSessionHydrating = true
      try {
        const snap = readNxtCalSession(this.$store.state.settings?.plugins)
        if (snap != null) this.session = snap
      } finally {
        this.$nextTick(() => {
          this.calSessionHydrating = false
        })
      }
    },
    resetBlockTicks() {
      this.blockTicks = { stepsX: null, stepsY: null, dX: null, dY: null }
    },

    // --- machine calls ---
    async waitFor(cond: () => boolean, ms: number): Promise<boolean> {
      const end = Date.now() + ms
      while (!cond()) {
        if (Date.now() > end) return false
        await new Promise((resolve: (v: void) => void) => setTimeout(resolve, 100))
      }
      return true
    },
    /**
     * Run a measuring macro and read the global it fills. The global is cleared first and the
     * panel waits to see it cleared, so a result left from an earlier run can't be read as new.
     */
    async runForResult(global: string, code: string): Promise<{ error: string | null; value: unknown }> {
      const send = (c: string) => this.sendCode(c)
      await ensureSetFirmwareGlobal(global, 'null', send)
      await this.waitFor(() => readFirmwareGlobal(this.globalOm, global) == null, 5000)
      const reply = await this.sendCode(code)
      const error = macroReplyError(reply)
      if (error) return { error, value: null }
      // sendCode returns at the macro's first reply, and the measurements take minutes with
      // prompts in between: wait until the global is set or the macro has stopped (up to 15 min).
      let seenBusy = false
      let state = measurementWait({ hasValue: false, status: undefined, messageBox: false, seenBusy })
      await this.waitFor(() => {
        const st = this.$store.state.machine.model.state
        const status = typeof st?.status === 'string' ? st.status : undefined
        if (status != null && status !== 'idle') seenBusy = true
        state = measurementWait({
          hasValue: readFirmwareGlobal(this.globalOm, global) != null,
          status,
          messageBox: st?.messageBox != null,
          seenBusy
        })
        return state !== 'running'
      }, 15 * 60 * 1000)
      const value = readFirmwareGlobal(this.globalOm, global)
      return { error: value != null ? null : this.t('resultMissing'), value }
    },
    /**
     * M5017 records the steps/mm in effect from the object model, which has 2 decimals. Swap in the
     * exact applied or saved value where it rounds to that, so proposals scale the real value.
     */
    withExactSteps<T extends { run: NxtCalBlockRun } | null>(parsed: T): T {
      if (parsed == null) return parsed
      const known = (a: Axis3) => this.session.pendingSteps[a] ?? this.savedCal('Steps', a)
      const r = parsed.run
      r.basis.stepsX = exactStepsPerMm(r.basis.stepsX, known('X'))
      r.basis.stepsY = exactStepsPerMm(r.basis.stepsY, known('Y'))
      r.stepsZ = exactStepsPerMm(r.stepsZ, known('Z'))
      return parsed
    },
    /**
     * Send an M92 or M425 and wait until the machine shows the new values: until then the old ones
     * would look like values set by hand. A reply with an error throws.
     */
    async sendSetting(code: string, live: 'liveSteps' | 'liveBacklash', values: Partial<Record<Axis3, number>>): Promise<void> {
      const error = macroReplyError(await this.sendCode(code))
      if (error) throw new Error(`${code}: ${error}`)
      const tol = live === 'liveSteps' ? 0.005 : 0.0005
      const axes = Object.keys(values) as Axis3[]
      await this.waitFor(() => axes.every((a) => Math.abs((this[live][a] ?? 0) - (values[a] ?? 0)) <= tol + 1e-9), 5000)
    },
    /** The applied deflection, kept for Save once the machine shows it (until then Save would write the old one). */
    async keepAppliedDeflection(d: number[]): Promise<void> {
      this.session.pendingDeflection = d
      await this.waitFor(() => this.appliedDeflection != null, 5000)
    },
    async runBacklash(verify: boolean) {
      const axis = this.session.backlashAxis
      const side: 1 | -1 = axis === 'Z' ? 1 : this.session.dialSide
      const savedM425 = this.liveBacklash[axis]
      this.busy = verify ? 'backlashCheck' : 'backlash'
      try {
        const code = `M5014 ${axis}0 D${side} L2 R${BACKLASH_PAIRS} F300${verify ? ' V1' : ''}`
        const { error, value } = await this.runForResult('nxtCalBacklashMeas', code)
        const parsed = error ? null : parseBacklashMeas(value, { savedM425, side, pairs: BACKLASH_PAIRS })
        if (parsed == null || parsed.axis !== axis || parsed.verify !== verify) {
          // M5014 puts M425 back itself; re-send it in case it stopped some other way.
          await this.sendCode(`M425 ${axis}${savedM425}`)
          this.show(
            `${this.t('failed', { what: this.t('backlash.run', { axis }), error: error ?? this.t('resultMissing') })} ${this.t('backlash.restored', { value: this.fmt(savedM425, 3) })}`,
            'error'
          )
          return
        }
        if (verify) {
          this.session.backlashCheck[axis] = parsed.run
        } else {
          this.session.backlashMeas[axis] = parsed.run
          delete this.session.backlashCheck[axis]
        }
      } catch (e: any) {
        this.show(e?.message ?? 'M5014 failed', 'error')
      } finally {
        this.busy = null
      }
    },
    async applyBacklashValue(axis: Axis3, value: number) {
      if (!(value >= 0)) return
      this.busy = 'apply'
      try {
        await this.sendSetting(`M425 ${axis}${value}`, 'liveBacklash', { [axis]: value })
        this.session.pendingBacklash[axis] = value
        this.show(`${this.t('chip.applied')}: ${this.t('card.rowBacklash', { axis })} ${this.fmt(value, 3)} mm`, 'success')
      } catch (e: any) {
        this.show(e?.message ?? 'M425 failed', 'error')
      } finally {
        this.busy = null
      }
    },
    cancelBacklash() {
      const axis = this.session.backlashAxis
      delete this.session.backlashMeas[axis]
      delete this.session.backlashCheck[axis]
    },
    async runBlock(pos: 1 | 2) {
      this.busy = pos === 1 ? 'p1' : 'p2'
      try {
        const { error, value } = await this.runForResult('nxtCalBlockMeas', `M5017 P${pos}`)
        const parsed = error ? null : this.withExactSteps(parseBlockMeas(value))
        if (parsed == null || parsed.pos !== pos) {
          this.show(this.t('failed', { what: this.t('block.what', { n: pos }), error: error ?? this.t('resultMissing') }), 'error')
          return
        }
        if (pos === 1) this.session.blockP1 = parsed.run
        else this.session.blockP2 = parsed.run
      } catch (e: any) {
        this.show(e?.message ?? 'M5017 failed', 'error')
      } finally {
        this.busy = null
      }
    },
    toggleBlockTick(ev: { id: string; ticked: boolean }) {
      if (ev.id === 'stepsX' || ev.id === 'stepsY' || ev.id === 'dX' || ev.id === 'dY') {
        this.blockTicks[ev.id] = ev.ticked
      }
    },
    cancelBlock() {
      clearBlockPositions(this.session)
    },
    /**
     * The ticked rows: M92 for steps/mm, then the deflection and what it was measured with. An
     * axis whose deflection isn't applied keeps its old basis, so it shows out of date if its
     * steps/mm changed.
     */
    async applyBlock() {
      const r = this.blockResult
      const p1 = this.session.blockP1
      if (r == null || r.refusal != null || p1 == null || r.x == null || r.y == null) return
      const res = { X: r.x, Y: r.y }
      const steps: Partial<Record<'X' | 'Y', number>> = {}
      for (const a of ['X', 'Y'] as const) {
        const s = res[a]
        if (s.applySteps && s.newSteps != null) steps[a] = round(s.newSteps, 3)
      }
      const dTick = { X: this.blockTicks.dX ?? true, Y: this.blockTicks.dY ?? true }
      const old = this.liveDeflection ?? [0, 0, 0]
      const prev = this.storedBasis
      this.busy = 'apply'
      try {
        const m92 = (Object.keys(steps) as Array<'X' | 'Y'>).map((a) => `${a}${steps[a]}`).join(' ')
        if (m92) await this.sendSetting(`M92 ${m92}`, 'liveSteps', steps)
        for (const a of Object.keys(steps) as Array<'X' | 'Y'>) this.session.pendingSteps[a] = steps[a]
        if (dTick.X || dTick.Y) {
          const d = [
            dTick.X ? round(res.X.newD, 4) : old[0],
            dTick.Y ? round(res.Y.newD, 4) : old[1],
            0
          ]
          const basisFor = (a: 'X' | 'Y'): [number, number] => {
            if (dTick[a]) {
              return [steps[a] ?? (a === 'X' ? p1.basis.stepsX : p1.basis.stepsY), a === 'X' ? p1.basis.backlashX : p1.basis.backlashY]
            }
            if (prev) return a === 'X' ? [prev.stepsX, prev.backlashX] : [prev.stepsY, prev.backlashY]
            return a === 'X' ? [p1.basis.stepsX, p1.basis.backlashX] : [p1.basis.stepsY, p1.basis.backlashY]
          }
          const [sx, bx] = basisFor('X')
          const [sy, by] = basisFor('Y')
          const send = (c: string) => this.sendCode(c)
          await ensureSetFirmwareGlobal('nxtProbeDeflection', formatCalNumberVector(d), send)
          await ensureSetFirmwareGlobal(
            'nxtProbeDeflectionBasis',
            formatCalNumberVector(deflectionBasisToVector({ stepsX: sx, stepsY: sy, backlashX: bx, backlashY: by })),
            send
          )
          await this.keepAppliedDeflection(d)
        }
        clearBlockPositions(this.session)
        this.show(this.t('chip.applied'), 'success')
      } catch (e: any) {
        this.show(e?.message ?? 'Apply failed', 'error')
      } finally {
        this.busy = null
      }
    },
    async runZ() {
      this.busy = 'z'
      try {
        const { error, value } = await this.runForResult('nxtCalBlockMeas', 'M5017 P1 Z1')
        const parsed = error ? null : this.withExactSteps(parseBlockMeas(value))
        if (parsed == null || parsed.pos !== 1 || parsed.run.top == null) {
          this.show(this.t('failed', { what: this.t('z.what'), error: error ?? this.t('resultMissing') }), 'error')
          return
        }
        this.zTicked = null
        this.session.zMeas = parsed.run
      } catch (e: any) {
        this.show(e?.message ?? 'M5017 failed', 'error')
      } finally {
        this.busy = null
      }
    },
    async applyZ() {
      const r = this.zResult
      const ticked = this.zTicked ?? !this.zSmall
      if (r == null || r.refusal != null || r.newSteps == null || !ticked) return
      const v = round(r.newSteps, 3)
      this.busy = 'apply'
      try {
        await this.sendSetting(`M92 Z${v}`, 'liveSteps', { Z: v })
        this.session.pendingSteps.Z = v
        this.session.zMeas = null
        this.show(`${this.t('chip.applied')}: ${this.t('card.rowSteps', { axis: 'Z' })} ${this.fmt(v, 3)}`, 'success')
      } catch (e: any) {
        this.show(e?.message ?? 'M92 failed', 'error')
      } finally {
        this.busy = null
      }
    },
    async runCheck(kind: 'check' | 'far') {
      this.busy = kind
      try {
        const { error, value } = await this.runForResult('nxtCalBlockMeas', 'M5017 P1')
        const parsed = error ? null : this.withExactSteps(parseBlockMeas(value))
        if (parsed == null || parsed.pos !== 1) {
          this.show(this.t('failed', { what: this.t('check.what'), error: error ?? this.t('resultMissing') }), 'error')
          return
        }
        if (kind === 'check') this.session.blockCheck = parsed.run
        else this.session.blockFar = parsed.run
      } catch (e: any) {
        this.show(e?.message ?? 'M5017 failed', 'error')
      } finally {
        this.busy = null
      }
    },
    async runRepeatability() {
      this.busy = 'm6523'
      try {
        const error = macroReplyError(await this.sendCode('M6523 B0 C10'))
        if (error) this.show(error, 'error')
      } catch (e: any) {
        this.show(e?.message ?? 'M6523 failed', 'error')
      } finally {
        this.busy = null
      }
    },

    // --- direct entry ---
    openTyped(ev: { kind: NxtCalCellKind; axis: string }) {
      const axis = ev.axis as Axis3
      if (ev.kind === 'deflection' && axis === 'Z') return
      this.typedEdit = { kind: ev.kind, axis }
      const old = this.typedOld
      this.typedText = old == null ? '' : String(old)
    },
    closeTyped() {
      this.typedEdit = null
      this.typedText = ''
    },
    async applyTyped() {
      const e: NxtTypedEdit | null = this.typedEdit
      const v = this.typedValue
      const c = this.typedChange
      if (e == null || v == null || c == null || c.refusal != null) return
      this.busy = 'typed'
      try {
        if (e.kind === 'steps') {
          await this.sendSetting(`M92 ${e.axis}${v}`, 'liveSteps', { [e.axis]: v })
          this.session.pendingSteps[e.axis] = v
        } else if (e.kind === 'backlash') {
          await this.sendSetting(`M425 ${e.axis}${v}`, 'liveBacklash', { [e.axis]: v })
          this.session.pendingBacklash[e.axis] = v
        } else {
          // A typed deflection is right for the machine as it is now: that axis's basis is the
          // live steps/mm and backlash; the other axis keeps its own.
          const live = this.liveBasis
          const old = this.liveDeflection ?? [0, 0, 0]
          const d = [old[0], old[1], 0]
          d[AXIS_INDEX[e.axis]] = v
          const prev = this.storedBasis ?? live
          const send = (code: string) => this.sendCode(code)
          await ensureSetFirmwareGlobal('nxtProbeDeflection', formatCalNumberVector(d), send)
          if (live != null && prev != null) {
            const b: NxtDeflectionBasis =
              e.axis === 'X'
                ? { ...prev, stepsX: live.stepsX, backlashX: live.backlashX }
                : { ...prev, stepsY: live.stepsY, backlashY: live.backlashY }
            await ensureSetFirmwareGlobal('nxtProbeDeflectionBasis', formatCalNumberVector(deflectionBasisToVector(b)), send)
          }
          await this.keepAppliedDeflection(d)
        }
        this.closeTyped()
      } catch (err: any) {
        this.show(err?.message ?? 'Apply failed', 'error')
      } finally {
        this.busy = null
      }
    },

    // --- Advanced ---
    async applyBlockSizes(sizes: number[] | null) {
      this.busy = 'sizes'
      try {
        await ensureSetFirmwareGlobal(
          'nxtCalBlockMm',
          sizes == null ? 'null' : formatCalNumberVector(sizes),
          (c: string) => this.sendCode(c)
        )
        this.blockSizesChanged = true
      } catch (e: any) {
        this.show(e?.message ?? 'Failed to set the block sizes', 'error')
      } finally {
        this.busy = null
      }
    },

    // --- step 0 (from #131) ---
    async runDatumSetup() {
      if (!this.canRunM5016) {
        this.show(this.t('readyBlockM5016'), 'error')
        return
      }
      this.datumBusy = true
      try {
        await this.sendCode('M5016')
        const g = this.$store.state.machine.model.global
        const pos = readConfigVector(readFirmwareGlobal(g, 'nxtToolSetterPos'))
        const virt = readConfigNumber(readFirmwareGlobal(g, 'nxtProbeVirtualTsZ'))
        const zOk =
          (pos != null && pos.length >= 3 && typeof pos[2] === 'number' && Number.isFinite(pos[2])) ||
          (virt != null && Number.isFinite(virt))
        this.show(this.t(zOk ? 'datumSetupDone' : 'datumSetupIncomplete'), zOk ? 'success' : 'warning')
      } catch (e: any) {
        this.show(e?.message ?? 'Datum setup (M5016) failed', 'error')
      } finally {
        this.datumBusy = false
      }
    },
    async parkAndLoadProbe() {
      if (!this.canEnableProbeFromPhase0) {
        const detail = this.enableProbeBlockerLabels.length > 0 ? `: ${this.enableProbeBlockerLabels.join('; ')}` : ''
        this.show(this.t('readyBlockEnableProbe') + detail, 'warning')
        return
      }
      this.probeLoadBusy = true
      try {
        await enableNxtProbeTool((c: string) => this.sendCode(c), this.probeToolIdResolved)
        this.show(this.t('enableProbeDone', [this.probeToolLabel]), 'success')
      } catch (e: any) {
        this.show(e?.message ?? 'Enable Probe failed', 'error')
      } finally {
        this.probeLoadBusy = false
      }
    },

    // --- A axis (unchanged) ---
    async runRotary(code: string) {
      try {
        await this.sendCode(code)
        this.show(`Executed ${code}`, 'success')
      } catch (e: any) {
        this.show(e?.message ?? 'Command failed', 'error')
      }
    },
    async applyASteps() {
      if (this.aProposed == null) return
      if (!window.confirm(`Set A steps/mm to ${this.aProposed.toFixed(4)} (M4806)?`)) return
      try {
        await this.sendCode(cmdM4806SetSteps(this.aProposed))
        this.session.pendingSteps.A = this.aProposed
        this.show('A steps applied (M4806)', 'success')
      } catch (e: any) {
        this.show(e?.message ?? 'Setting A steps/mm (M4806) failed', 'error')
      }
    },

    // --- Save ---
    mergePendingIntoDraft(draft: NxtUserConfigDraft): void {
      // Custom: nxtCustom*Steps / *Backlash feed the generated pack overlays (steps.g, drives-overlay.g).
      // Other platforms: nxtCalSteps / nxtCalBacklash {X, Y, Z, A}, which nxt-cal-apply.g re-applies
      // near the end of nxt.g, after config.g and the machine pack (#70).
      if (this.isCustomPlatform) {
        for (const [key, value] of customCalPendingKeys(this.appliedSteps, this.appliedBacklash)) {
          draft[key] = value
        }
      } else {
        draft.nxtCalSteps = mergeCalAxisVector(draft.nxtCalSteps, this.appliedSteps)
        draft.nxtCalBacklash = mergeCalAxisVector(draft.nxtCalBacklash, this.appliedBacklash)
      }
      const d = this.appliedDeflection
      if (d != null) draft.nxtProbeDeflection = [d[0], d[1], 0]
    },
    /**
     * After Save, set the saved steps/backlash live too. Configuration (its form follows these globals),
     * VFD and the next Calibration Save rebuild nxt-user-vars.g from the OM, and Custom's Save also
     * regenerates steps.g / drives-overlay.g from it: values only in the file would be written back
     * with the old ones. Call before the pending values are cleared.
     */
    async setSavedCalibrationLive(draft: NxtUserConfigDraft): Promise<void> {
      const send = (c: string) => this.sendCode(c)
      try {
        if (this.isCustomPlatform) {
          for (const [key, value] of customCalPendingKeys(this.appliedSteps, this.appliedBacklash)) {
            await ensureSetFirmwareGlobal(key, formatPersistedNumber(value), send)
          }
          return
        }
        if (draft.nxtCalSteps != null) {
          await ensureSetFirmwareGlobal('nxtCalSteps', formatCalAxisVector(draft.nxtCalSteps), send)
        }
        if (draft.nxtCalBacklash != null) {
          await ensureSetFirmwareGlobal('nxtCalBacklash', formatCalAxisVector(draft.nxtCalBacklash), send)
        }
      } catch (e) {
        console.warn('nxt: live steps / backlash after Calibration Save', e)
      }
    },
    async saveCalibration() {
      if (!this.canSaveCalibration) {
        this.show(this.t(this.basisState === 'stale' ? 'saveBlockedStale' : 'saveBlockedDeflection'), 'error')
        this.session.openStep = '2'
        return
      }
      await this.saveFromMachine()
    },
    /** Step 0's Save. The datum comes before the deflection, so it only waits for one that's out of date (#190). */
    async saveDatum() {
      if (this.touchProbeReady && this.basisState === 'stale') {
        this.show(this.t('saveBlockedStale'), 'error')
        this.session.openStep = '2'
        return
      }
      await this.saveFromMachine()
    },
    async saveFromMachine() {
      this.saving = true
      try {
        // The deflection's basis and the block sizes come with the OM snapshot.
        const draft = snapshotConfigFromOm(this.$store.state.machine.model.global)
        this.mergePendingIntoDraft(draft)
        const result = await persistNxtUserConfig(draft, {
          sendCode: (c) => this.sendCode(c),
          isConnected: this.isConnected,
          deployCustomPack: this.isCustomPlatform
        })
        await this.setSavedCalibrationLive(draft)
        clearSessionAfterSave(this.session)
        this.blockSizesChanged = false
        this.flushPersistCalSession()
        this.show(this.t(result.customDeployed.length > 0 ? 'savedCustom' : 'saved'), 'success')
      } catch (e: any) {
        this.show(e?.message ?? 'Save failed', 'error')
      } finally {
        this.saving = false
      }
    }
  }
})
</script>

<style scoped>
.cal-check-list {
  padding-left: 1.25rem;
}
</style>
