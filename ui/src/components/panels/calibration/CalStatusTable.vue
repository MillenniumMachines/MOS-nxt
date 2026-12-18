<template>
  <div>
    <div class="d-flex align-baseline flex-wrap ga-2 mb-1">
      <span class="text-subtitle-2">{{ t('status.title') }}</span>
      <span class="text-caption text-medium-emphasis">{{ t('status.hint') }}</span>
    </div>
    <v-table density="compact" class="cal-status-table">
      <thead>
        <tr>
          <th>{{ t('status.axis') }}</th>
          <th>{{ t('status.steps') }}</th>
          <th>{{ t('status.backlash') }}</th>
          <th>{{ t('status.deflection') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.axis">
          <td class="font-weight-medium">{{ row.axis }}</td>
          <td v-for="kind in kinds" :key="row.axis + kind">
            <template v-if="row[kind] != null">
              <v-btn
                variant="text"
                size="small"
                class="px-1 text-none cal-cell"
                :disabled="disabled || !row[kind]!.editable"
                :active="editing != null && editing.axis === row.axis && editing.kind === kind"
                @click="$emit('edit', { kind, axis: row.axis })"
              >
                <span class="font-weight-medium">{{ row[kind]!.text }}</span>
                <v-icon size="x-small" class="ml-1" icon="mdi-pencil" />
              </v-btn>
              <span v-if="row[kind]!.sub" class="text-caption text-medium-emphasis ml-1">{{ row[kind]!.sub }}</span>
              <v-chip size="x-small" class="ml-1" variant="tonal" :color="stateColor(row[kind]!.state)">
                {{ t(`status.state.${row[kind]!.state}`) }}
              </v-chip>
            </template>
            <span v-else class="text-caption text-medium-emphasis">{{ t('status.zNoDeflection') }}</span>
          </td>
        </tr>
      </tbody>
    </v-table>
  </div>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue'

export type NxtCalCellKind = 'steps' | 'backlash' | 'deflection'
export type NxtCalCellState = 'notMeasured' | 'applied' | 'saved' | 'config' | 'stale' | 'notRecorded'

export type NxtCalStatusCell = {
  text: string
  /** Shown after the value, e.g. the nominal steps/mm. */
  sub?: string
  state: NxtCalCellState
  editable: boolean
}

export type NxtCalStatusRow = {
  axis: 'X' | 'Y' | 'Z'
  steps: NxtCalStatusCell
  backlash: NxtCalStatusCell
  /** Null for Z: deflection isn't used there. */
  deflection: NxtCalStatusCell | null
}

/** The machine's steps/mm, backlash and probe deflection, each with its state; a value opens direct entry. */
export default defineComponent({
  name: 'CalStatusTable',
  props: {
    rows: { type: Array as PropType<NxtCalStatusRow[]>, required: true },
    disabled: { type: Boolean, default: false },
    editing: {
      type: Object as PropType<{ kind: NxtCalCellKind; axis: string } | null>,
      default: null
    }
  },
  emits: ['edit'],
  data() {
    return { kinds: ['steps', 'backlash', 'deflection'] as NxtCalCellKind[] }
  },
  methods: {
    t(key: string): string {
      return this.$t(`plugins.nxt.panels.calibration.${key}`).toString()
    },
    stateColor(state: NxtCalCellState): string {
      switch (state) {
        case 'applied':
          return 'warning'
        case 'saved':
          return 'success'
        case 'stale':
          return 'error'
        default:
          return 'grey'
      }
    }
  }
})
</script>

<style scoped>
.cal-status-table td {
  white-space: nowrap;
}
.cal-cell {
  min-width: 0;
}
</style>
