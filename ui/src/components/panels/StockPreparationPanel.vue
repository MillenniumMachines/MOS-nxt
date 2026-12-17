<template>
    <v-card class="nxt-stock-preparation-panel">
    <v-card-text>
      <v-alert
        type="warning"
        density="compact"
        variant="outlined"
        class="mb-4"
        :title="$t('plugins.nxt.panels.stockPreparation.experimental')"
      >
        {{ $t('plugins.nxt.panels.stockPreparation.experimentalHint') }}
      </v-alert>
      <v-row>
        <!-- Left Column: preview (2/3 width) -->
        <v-col cols="12" lg="8">
          <v-card flat>
            <div class="nxt-sp-preview-heading d-flex align-center">
              <v-card-subtitle class="font-weight-bold d-flex align-center">
                <v-icon class="mr-2" size="small">mdi-eye</v-icon>
                Toolpath Preview
              </v-card-subtitle>
              <v-spacer />
              <v-chip v-if="pendingFields.length > 0" color="warning" size="small" class="mr-4" @click="commitAll">
                Pending ({{ pendingFields.length }})
              </v-chip>
            </div>
            <v-card-text>
              <div class="toolpath-preview-container">
                <svg
                  v-if="svgPreview.stockPathD"
                  class="nxt-sp-svg"
                  xmlns="http://www.w3.org/2000/svg"
                  :viewBox="svgPreview.viewBox"
                  preserveAspectRatio="xMidYMid meet"
                >
                  <path
                    :d="svgPreview.stockPathD"
                    class="nxt-sp-svg-stock"
                    fill="rgba(120, 144, 156, 0.08)"
                    :stroke-width="svgPreview.strokeStock"
                    stroke-linejoin="round"
                  />
                  <path
                    v-if="svgPreview.rapidPathD"
                    :d="svgPreview.rapidPathD"
                    class="nxt-sp-svg-rapid"
                    fill="none"
                    :stroke-width="svgPreview.strokeRapid"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <path
                    v-if="svgPreview.cutPathD"
                    :d="svgPreview.cutPathD"
                    class="nxt-sp-svg-cut"
                    fill="none"
                    :stroke-width="svgPreview.strokeCut"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <!-- X0 Y0, drawn with arrows 40 units long and scaled to fit -->
                  <g
                    class="nxt-sp-svg-origin"
                    :transform="`translate(${svgPreview.origin.x} ${svgPreview.origin.y}) scale(${svgPreview.origin.arrow / 40})`"
                  >
                    <path d="M 0,-32 V 0 H 32" class="nxt-sp-svg-origin-halo" />
                    <path d="M 0,-32 V 0 H 32" class="nxt-sp-svg-origin-axes" />
                    <path d="M 40,0 l -10,-5 v 10 z M 0,-40 l -5,10 h 10 z" />
                    <circle r="4" />
                    <text x="44" y="5">X</text>
                    <text y="-45" text-anchor="middle">Y</text>
                    <text x="-8" y="17" text-anchor="end">X0 Y0</text>
                  </g>
                </svg>
                <div v-else class="text-caption pa-4 text-center">
                  {{ errors[0] || 'Configure valid stock dimensions to show preview.' }}
                </div>
              </div>
              <div class="text-caption mt-2 text-grey">
                Top view. Orange dashed lines are rapid moves; teal solid lines are cuts.
                The red mark is X0 Y0 of {{ workplaceLabel }}.
              </div>
            </v-card-text>
          </v-card>
        </v-col>

        <!-- Right Column: settings (1/3 width) -->
        <v-col cols="12" lg="4">
          <v-form ref="setupForm" v-model="formValid">
            <v-expansion-panels v-model="openSettings" variant="accordion" multiple>
              <!-- Tool Configuration -->
              <v-expansion-panel>
                <v-expansion-panel-title>
                  <div>
                    <v-icon class="mr-2" size="small">mdi-tools</v-icon>
                    Tool Configuration
                  </div>
                </v-expansion-panel-title>
                <v-expansion-panel-text>
                  <v-row>
                    <v-col cols="12">
                      <div v-if="toolNumber !== null" class="text-body-2 mb-2">
                        Loaded tool: T{{ toolNumber }}
                      </div>
                      <v-alert v-else type="warning" density="compact" variant="outlined" class="mb-2">
                        No tool loaded. You can preview a path, but not save or run it.
                      </v-alert>
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="toolRadiusInput"
                        @blur="commit('toolRadius')"
                        @keyup.enter="commit('toolRadius')"
                        :append-inner-icon="isPending('toolRadius') ? 'mdi-timer-sand' : undefined"
                        label="Tool radius *"
                        type="number"
                        step="0.1"
                        suffix="mm"
                        :rules="[v => v > 0 || 'Must be positive', v => v < 50 || 'Must be less than 50mm']"
                        :hint="toolRadiusHint"
                        persistent-hint
                        :disabled="uiFrozen"
                      />
                    </v-col>
                  </v-row>
                </v-expansion-panel-text>
              </v-expansion-panel>

              <!-- Stock Geometry -->
              <v-expansion-panel value="stock">
                <v-expansion-panel-title>
                  <div>
                    <v-icon class="mr-2" size="small">mdi-cube</v-icon>
                    Stock Geometry
                  </div>
                </v-expansion-panel-title>
                <v-expansion-panel-text>
                  <v-row>
                    <v-col cols="12">
                      <v-radio-group v-model="stockShape" inline density="compact">
                        <v-radio label="Rectangular" value="rectangular" />
                        <v-radio label="Circular" value="circular" />
                      </v-radio-group>
                    </v-col>
                  </v-row>

                  <!-- Rectangular Stock -->
                  <v-row v-if="stockShape === 'rectangular'">
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="stockXInput"
                        @blur="commit('stockX')"
                        @keyup.enter="commit('stockX')"
                        :append-inner-icon="isPending('stockX') ? 'mdi-timer-sand' : undefined"
                        label="X size *"
                        type="number"
                        step="1"
                        suffix="mm"
                        :rules="[v => v > 0 || 'Must be positive', v => v <= 1000 || 'Must be <= 1000mm']"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="stockYInput"
                        @blur="commit('stockY')"
                        @keyup.enter="commit('stockY')"
                        :append-inner-icon="isPending('stockY') ? 'mdi-timer-sand' : undefined"
                        label="Y size *"
                        type="number"
                        step="1"
                        suffix="mm"
                        :rules="[v => v > 0 || 'Must be positive', v => v <= 1000 || 'Must be <= 1000mm']"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12">
                      <v-select
                        v-model="originPosition"
                        :items="originPositions"
                        item-title="text"
                        item-value="value"
                        label="Origin position"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                  </v-row>

                  <!-- Circular Stock -->
                  <v-row v-if="stockShape === 'circular'">
                    <v-col cols="12">
                      <v-text-field
                        v-model="stockDiameterInput"
                        @blur="commit('stockDiameter')"
                        @keyup.enter="commit('stockDiameter')"
                        :append-inner-icon="isPending('stockDiameter') ? 'mdi-timer-sand' : undefined"
                        label="Diameter *"
                        type="number"
                        step="1"
                        suffix="mm"
                        :rules="[v => v > 0 || 'Must be positive', v => v <= 500 || 'Must be <= 500mm']"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12">
                      <v-alert density="compact" variant="outlined" type="info" class="ma-0">
                        <div class="text-caption">
                          Origin: Center (fixed for circular stock)
                        </div>
                      </v-alert>
                    </v-col>
                  </v-row>
                </v-expansion-panel-text>
              </v-expansion-panel>

              <!-- Facing Pattern -->
              <v-expansion-panel>
                <v-expansion-panel-title>
                  <div>
                    <v-icon class="mr-2" size="small">mdi-axis-arrow</v-icon>
                    Facing Pattern
                  </div>
                </v-expansion-panel-title>
                <v-expansion-panel-text>
                  <v-row>
                    <v-col cols="12">
                      <v-select
                        v-model="facingPattern"
                        :items="facingPatterns"
                        item-title="text"
                        item-value="value"
                        label="Pattern type"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col v-if="facingPattern !== 'spiral'" cols="12" md="6">
                      <v-text-field
                        v-model="patternAngleInput"
                        @blur="commit('patternAngle')"
                        @keyup.enter="commit('patternAngle')"
                        :append-inner-icon="isPending('patternAngle') ? 'mdi-timer-sand' : undefined"
                        label="Pattern angle"
                        type="number"
                        step="45"
                        suffix="°"
                        :rules="[v => v >= 0 && v <= 360 || 'Must be 0-360°']"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col v-if="facingPattern !== 'zigzag'" cols="12">
                      <v-radio-group v-model="millingDirection" inline density="compact">
                        <v-radio label="Climb milling (recommended)" value="climb" />
                        <v-radio label="Conventional milling" value="conventional" />
                      </v-radio-group>
                    </v-col>
                    <v-col v-if="facingPattern === 'spiral'" cols="12">
                      <v-radio-group v-model="spiralDirection" inline density="compact">
                        <v-radio label="Outside in (recommended)" value="outside-in" />
                        <v-radio label="Inside out" value="inside-out" />
                      </v-radio-group>
                      <div v-if="spiralDirection === 'inside-out'" class="text-caption">
                        Starts by plunging into the middle of the stock, so it needs a centre-cutting tool.
                      </div>
                    </v-col>
                    <v-col v-if="facingPattern === 'spiral'" cols="12">
                      <div class="d-flex align-center text-body-2">
                        Spiral resolution: {{ spiralSegmentsPerRevolution }} segments/revolution
                        <v-spacer />
                        <span class="text-caption">
                          {{ (360 / spiralSegmentsPerRevolution).toFixed(1) }}° per segment
                        </span>
                      </div>
                      <v-slider
                        v-model="spiralSegmentsPerRevolution"
                        :min="10"
                        :max="40"
                        :step="10"
                        :disabled="uiFrozen"
                      >
                        <template v-slot:prepend>
                          <v-icon size="small">mdi-speedometer-slow</v-icon>
                          <span class="text-caption ml-1">Fast</span>
                        </template>
                        <template v-slot:append>
                          <span class="text-caption mr-1">Accurate</span>
                          <v-icon size="small">mdi-speedometer</v-icon>
                        </template>
                      </v-slider>
                    </v-col>
                  </v-row>
                </v-expansion-panel-text>
              </v-expansion-panel>

              <!-- Cutting Parameters -->
              <v-expansion-panel>
                <v-expansion-panel-title>
                  <div>
                    <v-icon class="mr-2" size="small">mdi-sine-wave</v-icon>
                    Cutting Parameters
                  </div>
                </v-expansion-panel-title>
                <v-expansion-panel-text>
                  <v-row>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="stepoverInput"
                        @blur="commit('stepover')"
                        @keyup.enter="commit('stepover')"
                        :append-inner-icon="isPending('stepover') ? 'mdi-timer-sand' : undefined"
                        label="Stepover"
                        type="number"
                        step="5"
                        suffix="%"
                        :rules="[v => v > 0 && v <= 100 || 'Must be 1-100%']"
                        hint="Percentage of tool diameter"
                        persistent-hint
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="stepdownInput"
                        @blur="commit('stepdown')"
                        @keyup.enter="commit('stepdown')"
                        :append-inner-icon="isPending('stepdown') ? 'mdi-timer-sand' : undefined"
                        label="Stepdown"
                        type="number"
                        step="0.1"
                        suffix="mm"
                        :rules="[v => v > 0 && v <= 10 || 'Must be 0.01-10mm']"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="totalDepthInput"
                        @blur="commit('totalDepth')"
                        @keyup.enter="commit('totalDepth')"
                        :append-inner-icon="isPending('totalDepth') ? 'mdi-timer-sand' : undefined"
                        label="Total depth"
                        type="number"
                        step="0.1"
                        suffix="mm"
                        :rules="[v => v > 0 && v <= 100 || 'Must be 0.01-100mm']"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="zOffsetInput"
                        @blur="commit('zOffset')"
                        @keyup.enter="commit('zOffset')"
                        :append-inner-icon="isPending('zOffset') ? 'mdi-timer-sand' : undefined"
                        label="Z offset"
                        type="number"
                        step="0.1"
                        suffix="mm"
                        hint="Starting Z height from WCS origin"
                        persistent-hint
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="safeZHeightInput"
                        @blur="commit('safeZHeight')"
                        @keyup.enter="commit('safeZHeight')"
                        :append-inner-icon="isPending('safeZHeight') ? 'mdi-timer-sand' : undefined"
                        label="Safe Z height"
                        type="number"
                        step="1"
                        suffix="mm"
                        :rules="[v => v > 0 && v <= 100 || 'Must be 0-100mm']"
                        hint="Height above the stock top for rapid moves"
                        persistent-hint
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-checkbox
                        v-model="clearStockExit"
                        label="Run off the edges of the stock"
                        :hint="clearStockExit
                          ? `The tool goes ${(toolRadius + 1).toFixed(1)} mm past each edge, so keep clamps clear of it`
                          : 'The tool stays inside the edges: it plunges into the stock and leaves the corners uncut'"
                        persistent-hint
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12">
                      <v-checkbox
                        v-model="finishingPass"
                        label="Finishing pass"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col v-if="finishingPass" cols="12" md="6">
                      <v-text-field
                        v-model="finishingPassHeightInput"
                        @blur="commit('finishingPassHeight')"
                        @keyup.enter="commit('finishingPassHeight')"
                        :append-inner-icon="isPending('finishingPassHeight') ? 'mdi-timer-sand' : undefined"
                        label="Finishing pass height"
                        type="number"
                        step="0.1"
                        suffix="mm"
                        :rules="finishingPassRules"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col v-if="finishingPass" cols="12" md="6">
                      <v-text-field
                        v-model="finishingPassOffsetInput"
                        @blur="commit('finishingPassOffset')"
                        @keyup.enter="commit('finishingPassOffset')"
                        :append-inner-icon="isPending('finishingPassOffset') ? 'mdi-timer-sand' : undefined"
                        label="Finishing pass offset"
                        type="number"
                        step="0.1"
                        suffix="mm"
                        hint="Moves the finishing passes sideways, so they don't follow the roughing passes"
                        persistent-hint
                        :disabled="uiFrozen"
                      />
                    </v-col>
                  </v-row>
                </v-expansion-panel-text>
              </v-expansion-panel>

              <!-- Feed, Speed and Coolant -->
              <v-expansion-panel>
                <v-expansion-panel-title>
                  <div>
                    <v-icon class="mr-2" size="small">mdi-speedometer</v-icon>
                    Feed, Speed and Coolant
                  </div>
                </v-expansion-panel-title>
                <v-expansion-panel-text>
                  <v-row>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="feedRateXYInput"
                        @blur="commit('feedRateXY')"
                        @keyup.enter="commit('feedRateXY')"
                        :append-inner-icon="isPending('feedRateXY') ? 'mdi-timer-sand' : undefined"
                        label="Horizontal feed"
                        type="number"
                        step="100"
                        suffix="mm/min"
                        :rules="[v => v > 0 || 'Must be positive']"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="feedRateZInput"
                        @blur="commit('feedRateZ')"
                        @keyup.enter="commit('feedRateZ')"
                        :append-inner-icon="isPending('feedRateZ') ? 'mdi-timer-sand' : undefined"
                        label="Vertical feed"
                        type="number"
                        step="50"
                        suffix="mm/min"
                        :rules="[v => v > 0 || 'Must be positive']"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-text-field
                        v-model="spindleSpeedInput"
                        @blur="commit('spindleSpeed')"
                        @keyup.enter="commit('spindleSpeed')"
                        :append-inner-icon="isPending('spindleSpeed') ? 'mdi-timer-sand' : undefined"
                        label="Spindle speed"
                        type="number"
                        step="1000"
                        suffix="RPM"
                        :rules="[v => v > 0 || 'Must be positive']"
                        :disabled="uiFrozen"
                      />
                    </v-col>
                    <v-col cols="12" md="6">
                      <v-select
                        :model-value="usableCoolant"
                        @update:model-value="coolant = $event"
                        :items="coolants"
                        item-title="text"
                        item-value="value"
                        label="Coolant"
                        hint="Lists the outputs set up on the Configuration tab"
                        persistent-hint
                        :disabled="uiFrozen"
                      />
                    </v-col>
                  </v-row>
                </v-expansion-panel-text>
              </v-expansion-panel>
            </v-expansion-panels>
          </v-form>

          <v-card variant="outlined" class="mt-4">
            <v-card-subtitle class="font-weight-bold">
              <v-icon class="mr-2" size="small">mdi-chart-box</v-icon>
              Statistics
            </v-card-subtitle>
            <v-card-text>
              <v-row density="compact">
                <v-col cols="12">
                  <div class="text-caption">Roughing passes</div>
                  <div class="text-h6">{{ statistics.roughingPasses }}</div>
                </v-col>
                <v-col cols="12">
                  <div class="text-caption">Finishing pass</div>
                  <div class="text-h6">{{ statistics.finishingPass ? 'Yes' : 'No' }}</div>
                </v-col>
                <v-col cols="12">
                  <div class="text-caption">Total distance</div>
                  <div class="text-h6">{{ statistics.totalDistance }} mm</div>
                </v-col>
                <v-col cols="12">
                  <div class="text-caption">Estimated cutting time</div>
                  <div class="text-h6">{{ formatTime(statistics.estimatedTime) }}</div>
                </v-col>
              </v-row>
            </v-card-text>
          </v-card>

          <!-- File Management (in right column) -->
          <v-card variant="outlined" class="mt-4">
            <v-card-subtitle class="font-weight-bold">
              <v-icon class="mr-2" size="small">mdi-content-save</v-icon>
              File Management
            </v-card-subtitle>
            <v-card-text>
              <v-row>
                <v-col cols="12">
                  <v-text-field
                    v-model="filenameInput"
                    @blur="commit('filename')"
                    @keyup.enter="commit('filename')"
                    :append-inner-icon="isPending('filename') ? 'mdi-timer-sand' : undefined"
                    label="Filename"
                    suffix=".gcode"
                    :rules="[v => !!v || 'Filename required', v => /^[a-zA-Z0-9_-]+$/.test(v) || 'Invalid filename']"
                    hint="Saved in 0:/gcodes/. Replaces a file with the same name."
                    persistent-hint
                    density="compact"
                  />
                </v-col>
              </v-row>
              <v-alert v-if="runBlocker" type="warning" density="compact" variant="outlined" class="my-3">
                {{ runBlocker }}
              </v-alert>
              <v-btn
                block
                color="secondary"
                class="my-3"
                :disabled="!!saveBlocker"
                :loading="saving"
                @click="save"
              >
                <v-icon class="mr-2">mdi-content-save</v-icon>
                Save as file
              </v-btn>
              <v-btn block color="primary" :disabled="!!runBlocker || saving" @click="askToRun">
                <v-icon class="mr-2">mdi-play</v-icon>
                Run now
              </v-btn>
            </v-card-text>
          </v-card>
        </v-col>
      </v-row>
    </v-card-text>

    <v-dialog v-model="confirmRun" max-width="480">
      <v-card>
        <v-card-title>Start facing?</v-card-title>
        <v-card-text>
          <p class="mb-3">The spindle starts and the machine moves as soon as you press Start.</p>
          <ul class="ml-5">
            <li>Tool T{{ toolNumber }}, radius {{ toolRadius }} mm, at {{ spindleSpeed }} RPM</li>
            <li v-if="usableCoolant !== 'off'">{{ coolants.find((c) => c.value === usableCoolant).text }} coolant</li>
            <li>{{ workplaceLabel }}, with the top of the stock at Z{{ zOffset }}</li>
            <li>{{ stockLabel }}</li>
            <li>{{ totalDepth }} mm deep, in {{ toolpath.length }} {{ toolpath.length === 1 ? 'pass' : 'passes' }}</li>
            <li v-if="clearStockExit">The tool goes {{ (toolRadius + 1).toFixed(1) }} mm past each edge of the stock</li>
          </ul>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="confirmRun = false">Cancel</v-btn>
          <v-btn color="primary" variant="flat" :disabled="!!runBlocker" @click="run">Start</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-card>
</template>

<script lang="ts">
// @ts-nocheck - Options API component built through defineNxtComponent
import { defineNxtComponent } from '../base/BaseComponent.vue'
import store, { pluginCache, setPluginCache } from '../../compat/dwcStore'
import { generateToolpath, calculateToolpathStatistics } from '../../utils/toolpath'
import type { ToolpathGenerationParams, ToolpathPoint } from '../../utils/toolpath'
import { generateGCode, validateGCodeParameters } from '../../utils/gcode'
import { readFirmwareGlobal, readLegacyToolTableRadius } from '../../utils/nxtToolChangerOm'
import { keptSettings, stockPrepJobPath, stockPrepRunBlocker, stockPrepSaveBlocker } from '../../utils/stockPreparationJob'
import type { StockPrepState } from '../../utils/stockPreparationJob'
import { buildStockPreparationSvgPreview } from '../../utils/stockPreparationSvgPreview'

/** Settings typed into a text box. Each has a `<name>Input` buffer, applied on blur or Enter. */
const TYPED = {
  toolRadius: 3,
  stockX: 100,
  stockY: 75,
  stockDiameter: 100,
  patternAngle: 0,
  stepover: 30,
  stepdown: 1,
  totalDepth: 2,
  zOffset: 0,
  safeZHeight: 5,
  finishingPassHeight: 0.2,
  finishingPassOffset: 1.5, // half the tool radius, see the toolRadius watcher
  feedRateXY: 1000,
  feedRateZ: 300,
  spindleSpeed: 10000,
  filename: 'stock-prep-001'
}

/** Every setting. They're kept for the next visit. */
const SETTINGS = {
  ...TYPED,
  stockShape: 'rectangular',
  originPosition: 'front-left',
  facingPattern: 'zigzag',
  millingDirection: 'climb',
  spiralSegmentsPerRevolution: 30,
  spiralDirection: 'outside-in',
  clearStockExit: true,
  finishingPass: false,
  coolant: 'off',
  /** The tool, and its radius in the tool table, when toolRadius was last filled in from there */
  radiusFor: ''
}

/**
 * Facing toolpaths for the loaded tool in the active WCS.
 * The toolpath and G-code are computed from the settings, never stored, so what's saved
 * always matches what's shown.
 */
export default defineNxtComponent({
  name: 'NxtStockPreparationPanel',

  data() {
    const settings = keptSettings(SETTINGS, pluginCache('nxt', 'stockPreparation'))
    return {
      ...settings,
      ...Object.fromEntries(Object.keys(TYPED).map((name) => [`${name}Input`, settings[name]])),

      openSettings: ['stock'],
      formValid: null as boolean | null,
      saving: false,
      confirmRun: false,

      originPositions: [
        { text: 'Front Left', value: 'front-left' },
        { text: 'Front Center', value: 'front-center' },
        { text: 'Front Right', value: 'front-right' },
        { text: 'Center Left', value: 'center-left' },
        { text: 'Center', value: 'center-center' },
        { text: 'Center Right', value: 'center-right' },
        { text: 'Back Left', value: 'back-left' },
        { text: 'Back Center', value: 'back-center' },
        { text: 'Back Right', value: 'back-right' }
      ],

      facingPatterns: [
        { text: 'Rectilinear', value: 'rectilinear' },
        { text: 'Zigzag (Recommended)', value: 'zigzag' },
        { text: 'Spiral', value: 'spiral' }
      ]
    }
  },

  computed: {
    toolNumber(): number | null {
      return this.currentTool?.number ?? null
    },

    /** Radius of the loaded tool in nxt's tool table, or null when it has none */
    tableRadius(): number | null {
      if (this.toolNumber === null) return null
      const radius = readLegacyToolTableRadius(this.globals, this.toolNumber)
      return radius !== null && radius > 0 ? radius : null
    },

    toolRadiusHint(): string {
      if (this.tableRadius === null) return 'Enter the tool radius'
      return this.tableRadius === this.toolRadius
        ? `From the tool table (T${this.toolNumber})`
        : `The tool table has ${this.tableRadius} mm for T${this.toolNumber}`
    },

    spindle(): { min?: number; max?: number } | null {
      const id = readFirmwareGlobal(this.globals, 'nxtSpindleID')
      return store.state.machine.model.spindles?.[typeof id === 'number' ? id : 0] ?? null
    },

    /** Off, and the coolant outputs this machine has */
    coolants(): Array<{ text: string; value: string }> {
      const has = (pin: string) => readFirmwareGlobal(this.globals, 'nxtFeatureCoolantControl') && readFirmwareGlobal(this.globals, pin) != null
      return [
        { text: 'Off', value: 'off' },
        ...(has('nxtCoolantAirID') ? [{ text: 'Air', value: 'air' }] : []),
        ...(has('nxtCoolantMistID') ? [{ text: 'Mist', value: 'mist' }] : []),
        ...(has('nxtCoolantFloodID') ? [{ text: 'Flood', value: 'flood' }] : [])
      ]
    },

    /** The chosen coolant, or off when the machine no longer has that output */
    usableCoolant(): string {
      return this.coolants.some((c) => c.value === this.coolant) ? this.coolant : 'off'
    },

    params(): ToolpathGenerationParams {
      const rectangular = this.stockShape === 'rectangular'
      return {
        stock: {
          shape: this.stockShape,
          x: rectangular ? this.stockX : undefined,
          y: rectangular ? this.stockY : undefined,
          diameter: rectangular ? undefined : this.stockDiameter,
          originPosition: this.originPosition
        },
        cutting: {
          toolRadius: this.toolRadius,
          stepover: this.stepover,
          stepdown: this.stepdown,
          zOffset: this.zOffset,
          totalDepth: this.totalDepth,
          safeZHeight: this.safeZHeight,
          clearStockExit: this.clearStockExit,
          finishingPass: this.finishingPass,
          finishingPassHeight: this.finishingPassHeight,
          finishingPassOffset: this.finishingPassOffset
        },
        pattern: {
          type: this.facingPattern,
          angle: this.patternAngle,
          millingDirection: this.millingDirection,
          spiralSegmentsPerRevolution: this.spiralSegmentsPerRevolution,
          spiralDirection: this.spiralDirection
        },
        feeds: { xy: this.feedRateXY, z: this.feedRateZ, spindleSpeed: this.spindleSpeed, coolant: this.usableCoolant }
      }
    },

    errors(): string[] {
      return validateGCodeParameters(this.params)
    },

    toolpath(): ToolpathPoint[][] {
      return this.errors.length > 0 ? [] : generateToolpath(this.params)
    },

    statistics() {
      return calculateToolpathStatistics(this.toolpath, this.params.cutting)
    },

    svgPreview() {
      // Roughing levels are the same seen from above, so one of them is enough
      const levels = this.toolpath
      const shown = this.finishingPass && levels.length > 1 ? [levels[0], levels[levels.length - 1]] : levels.slice(0, 1)
      return buildStockPreparationSvgPreview(shown, this.params)
    },

    workplaceLabel(): string {
      const w = this.currentWorkplace
      return `WCS${w} (${w <= 6 ? `G${53 + w}` : `G59.${w - 6}`})`
    },

    stockLabel(): string {
      return this.stockShape === 'rectangular'
        ? `${this.stockX} x ${this.stockY} mm stock, origin at ${this.originPosition.split('-').join(' ')}`
        : `${this.stockDiameter} mm round stock, origin at its centre`
    },

    jobState(): StockPrepState {
      return {
        connected: this.isConnected,
        nxtReady: this.nxtReady,
        tool: this.toolNumber,
        probeTool: this.probeTool?.number ?? null,
        spindleSpeed: this.spindleSpeed,
        spindleMin: this.spindle?.min ?? null,
        spindleMax: this.spindle?.max ?? null,
        filename: this.filename,
        errors: this.formValid === false ? ['Fix the settings marked in red.', ...this.errors] : this.errors,
        status: store.state.machine.model.state.status,
        homed: this.allAxesHomed
      }
    },
    saveBlocker(): string | null {
      return stockPrepSaveBlocker(this.jobState)
    },
    runBlocker(): string | null {
      return stockPrepRunBlocker(this.jobState)
    },

    pendingFields(): string[] {
      return Object.keys(TYPED).filter((name) => this.isPending(name))
    },

    /** The settings to keep for the next visit, or null while one is marked in red */
    toKeep(): typeof SETTINGS | null {
      if (this.formValid === false) return null
      return Object.fromEntries(Object.keys(SETTINGS).map((name) => [name, this[name]]))
    },

    /** The loaded tool with its radius in the tool table, or '' until both are known */
    loadedTool(): string {
      return this.nxtReady && this.toolNumber !== null ? `T${this.toolNumber} R${this.tableRadius}` : ''
    }
  },

  watch: {
    toKeep(settings: typeof SETTINGS | null) {
      if (settings !== null) setPluginCache('nxt', 'stockPreparation', settings)
    },
    // Before loadedTool: that one runs immediately and changes toolRadius
    toolRadius(radius: number, before: number) {
      // Keep the default offset at half the radius until it's changed by hand
      if (this.finishingPassOffset === before / 2) this.setField('finishingPassOffset', radius / 2)
    },
    loadedTool: {
      immediate: true,
      handler(tool: string) {
        // A radius typed by hand stays until another tool is loaded or the tool table changes
        if (tool === '' || tool === this.radiusFor) return
        this.radiusFor = tool
        if (this.tableRadius !== null) this.setField('toolRadius', this.tableRadius)
      }
    }
  },

  methods: {
    setField(name: string, value: number | string) {
      this[name] = value
      this[`${name}Input`] = value
    },

    /** The number or text typed into a field's box, or null when it isn't usable */
    typedValue(name: string): number | string | null {
      const typed = this[`${name}Input`]
      if (typeof TYPED[name] === 'string') return String(typed ?? '')
      const n = parseFloat(typed)
      return Number.isFinite(n) ? n : null
    },

    isPending(name: string): boolean {
      return this.typedValue(name) !== this[name]
    },

    /** Apply a text box. An unusable value goes back to the one in use. */
    commit(name: string) {
      this.setField(name, this.typedValue(name) ?? this[name])
    },

    commitAll() {
      this.pendingFields.forEach((name) => this.commit(name))
    },

    /** Upload the program. Returns its path, or null when it wasn't saved. */
    async save(): Promise<string | null> {
      this.commitAll()
      const path = stockPrepJobPath(this.filename)
      if (this.saveBlocker !== null || path === null) return null
      this.saving = true
      try {
        const content = generateGCode(this.toolpath, this.params, this.toolNumber, this.currentWorkplace)
        await store.dispatch('machine/upload', { filename: path, content: new Blob([content], { type: 'text/plain' }) })
        return path
      } catch (error) {
        // DWC shows the upload error itself
        console.error('nxt: stock preparation upload failed:', error)
        return null
      } finally {
        this.saving = false
      }
    },

    askToRun() {
      this.commitAll()
      if (this.runBlocker === null) this.confirmRun = true
    },

    /** Save, then start it as a job, so that pausing and the job page work */
    async run() {
      this.confirmRun = false
      if (this.runBlocker !== null) return
      const path = await this.save()
      if (path === null) return
      await this.sendCode(`M32 "${path}"`)
      this.$router.push('/Job/Status')
    },

    formatTime(seconds: number): string {
      return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    }
  }
})
</script>

<style scoped>
.nxt-stock-preparation-panel {
  width: 100%;
}

/* The "Experimental" heading: Vuetify's default is larger than the page title */
.nxt-stock-preparation-panel :deep(.v-alert-title) {
  font-size: 1rem;
  font-weight: 700;
}

.nxt-sp-preview-heading {
  min-height: 28px; /* so the preview doesn't move when the Pending chip appears */
}

.toolpath-preview-container {
  border: 1px solid rgba(0, 0, 0, 0.12);
  border-radius: 4px;
  overflow: hidden;
  background: #eceff1;
  color: #37474f;
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 280px;
}

.nxt-sp-svg {
  display: block;
  width: 100%;
  height: 320px;
}

.nxt-sp-svg-stock {
  stroke: #546e7a;
}

.nxt-sp-svg-rapid {
  stroke: #ef6c00;
  stroke-dasharray: 4 3;
}

.nxt-sp-svg-cut {
  stroke: #00897b;
}

.nxt-sp-svg-origin {
  fill: #c62828;
  font-size: 14px;
  font-weight: 700;
}

.nxt-sp-svg-origin-axes {
  fill: none;
  stroke: #c62828;
  stroke-width: 3;
}

/* In the preview's background colour, so the mark stands out from the lines under it */
.nxt-sp-svg-origin-halo {
  fill: none;
  stroke: #eceff1;
  stroke-width: 6;
}

.nxt-sp-svg-origin text {
  paint-order: stroke;
  stroke: #eceff1;
  stroke-width: 4;
}
</style>
