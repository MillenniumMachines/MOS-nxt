<template>
  <svg
    :viewBox="`0 0 ${W} ${H}`"
    :width="W"
    :height="H"
    class="cal-block-diagram"
    role="img"
    :aria-label="label"
  >
    <!-- Axis arrows, bottom left: X to the right, Y up (top view, operator at the front) -->
    <g stroke="currentColor" stroke-width="1.2" fill="none">
      <line x1="12" :y1="H - 12" x2="40" :y2="H - 12" />
      <polyline :points="`36,${H - 15} 40,${H - 12} 36,${H - 9}`" />
      <line x1="12" :y1="H - 12" x2="12" :y2="H - 40" />
      <polyline :points="`9,${H - 36} 12,${H - 40} 15,${H - 36}`" />
    </g>
    <text x="43" :y="H - 9" font-size="10" fill="currentColor">X</text>
    <text x="8" :y="H - 43" font-size="10" fill="currentColor">Y</text>

    <!-- The block's footprint: 3 in × 1 in, on its side so it's 2 in tall -->
    <rect
      :x="rect.x"
      :y="rect.y"
      :width="rect.w"
      :height="rect.h"
      fill="currentColor"
      fill-opacity="0.12"
      stroke="currentColor"
      stroke-width="1.5"
      rx="2"
    />
    <!-- Where the probe starts: over the middle -->
    <circle :cx="cx" :cy="cy" r="3.5" fill="currentColor" />

    <!-- Size labels -->
    <text
      :x="cx"
      :y="rect.y + rect.h + 13"
      font-size="10"
      text-anchor="middle"
      fill="currentColor"
    >{{ pos === 1 ? '3 in' : '1 in' }}</text>
    <text
      :x="rect.x + rect.w + 6"
      :y="cy + 3"
      font-size="10"
      fill="currentColor"
    >{{ pos === 1 ? '1 in' : '3 in' }}</text>
    <text :x="W - 4" y="12" font-size="9" text-anchor="end" fill="currentColor" fill-opacity="0.75">{{ sideNote }}</text>
  </svg>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue'

/**
 * Top view of the 1-2-3 block in position 1 (3 in along X) or 2 (3 in along Y), standing on a
 * 1 × 3 in face. currentColor, so it follows DWC's light and dark themes.
 */
export default defineComponent({
  name: 'CalBlockDiagram',
  props: {
    pos: { type: Number as PropType<1 | 2>, required: true },
    label: { type: String, default: '' },
    sideNote: { type: String, default: '' }
  },
  data() {
    return { W: 190, H: 130 }
  },
  computed: {
    rect(): { x: number; y: number; w: number; h: number } {
      // 3 in = 90 px, 1 in = 30 px
      const long = 90
      const short = 30
      const w = this.pos === 1 ? long : short
      const h = this.pos === 1 ? short : long
      return { x: 60 + (90 - w) / 2, y: 20 + (90 - h) / 2, w, h }
    },
    cx(): number {
      return this.rect.x + this.rect.w / 2
    },
    cy(): number {
      return this.rect.y + this.rect.h / 2
    }
  }
})
</script>

<style scoped>
.cal-block-diagram {
  max-width: 100%;
  height: auto;
}
</style>
