<template>
  <v-card variant="outlined" class="pa-3 cal-change-card">
    <div v-if="title" class="text-subtitle-2 mb-2">{{ title }}</div>
    <v-table v-if="rows.length" density="compact" class="mb-2">
      <thead>
        <tr>
          <th v-if="tickable" class="px-1">{{ t('card.colApply') }}</th>
          <th>{{ t('card.colValue') }}</th>
          <th>{{ t('card.colNow') }}</th>
          <th>{{ t('card.colNew') }}</th>
          <th>{{ t('card.colChange') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td v-if="tickable" class="px-1">
            <v-checkbox-btn
              :model-value="row.ticked"
              density="compact"
              :disabled="busy || row.tickDisabled === true"
              @update:model-value="$emit('toggle', { id: row.id, ticked: !!$event })"
            />
          </td>
          <td>{{ row.label }}</td>
          <td>{{ row.now }}</td>
          <td class="font-weight-medium">{{ row.next }}</td>
          <td>
            <span>{{ row.change }}</span>
            <div v-if="row.note" class="text-caption text-medium-emphasis">{{ row.note }}</div>
          </td>
        </tr>
      </tbody>
    </v-table>
    <slot />
    <v-alert v-if="error" type="error" density="compact" variant="tonal" class="mb-2">{{ error }}</v-alert>
    <v-alert
      v-for="(w, i) in warnings"
      :key="'w' + i"
      type="warning"
      density="compact"
      variant="tonal"
      class="mb-2"
    >
      {{ w }}
    </v-alert>
    <p v-if="footer" class="text-caption text-medium-emphasis mb-2">{{ footer }}</p>
    <div class="d-flex flex-wrap ga-2">
      <v-btn color="primary" size="small" :loading="busy" :disabled="!canApply" @click="$emit('apply')">
        {{ applyLabel || t('card.apply') }}
      </v-btn>
      <v-btn variant="text" size="small" :disabled="busy" @click="$emit('cancel')">{{ t('card.cancel') }}</v-btn>
    </div>
  </v-card>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue'

export type NxtCalChangeRow = {
  id: string
  label: string
  now: string
  next: string
  change: string
  note?: string
  ticked: boolean
  tickDisabled?: boolean
}

/**
 * Old → new values before anything is sent to the machine (replaces window.confirm): one row per
 * value, an optional tick box per row, the warnings, and Apply / Cancel.
 */
export default defineComponent({
  name: 'CalChangeCard',
  props: {
    title: { type: String, default: '' },
    rows: { type: Array as PropType<NxtCalChangeRow[]>, default: () => [] },
    tickable: { type: Boolean, default: false },
    warnings: { type: Array as PropType<string[]>, default: () => [] },
    error: { type: String as PropType<string | null>, default: null },
    footer: { type: String, default: '' },
    applyLabel: { type: String, default: '' },
    busy: { type: Boolean, default: false },
    disabled: { type: Boolean, default: false }
  },
  emits: ['toggle', 'apply', 'cancel'],
  computed: {
    canApply(): boolean {
      if (this.disabled || this.busy || this.error) return false
      return !this.tickable || this.rows.some((r: NxtCalChangeRow) => r.ticked)
    }
  },
  methods: {
    t(key: string): string {
      return this.$t(`plugins.nxt.panels.calibration.${key}`).toString()
    }
  }
})
</script>
