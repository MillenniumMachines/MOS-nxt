# Stock Preparation UI - Implementation Approach

This document details the comprehensive approach for implementing the Stock Preparation UI feature (Issue #34) for nxt. This feature will enable operators to generate facing toolpaths for stock preparation directly from the DWC UI, with visual preview and direct execution capabilities.

---

## 1. Overview

### Purpose
The Stock Preparation UI provides a guided interface for generating facing operations to prepare raw stock material before machining. This eliminates the need for external CAM software for simple facing operations and provides immediate feedback through visual toolpath preview.

### Key Capabilities
- Interactive UI for configuring facing operations
- Real-time **2D SVG** plan-view toolpath preview (stock outline, rapids dashed, cuts solid); WebGL/3D preview disabled in the plugin for stability
- Multiple facing pattern support (rectilinear, zigzag, spiral)
- G-code generation for direct execution or file saving
- Integration with current tool and WCS settings

---

## 2. Input Parameters

The settings are kept for the next visit to the tab, reloads included. They're in DWC's cache, which the browser keeps unless DWC is set to store it on the board, so another computer has its own.

### 2.1 Tool Configuration
**Tool Radius** (`toolRadius`)
- **Type:** Number (mm)
- **Default:** Current tool radius from nxt's tool table (`global.nxtTT[tool][0]`, set by `M4000`) if a tool is loaded
- **Range:** 0.1mm - 50mm
- **Purpose:** Determines stepover calculations and toolpath boundaries
- **Source:** Read from nxt's tool table again when another tool is loaded or the table's radius changes (RRF does not store tool radius). Until then, a radius typed by hand is kept
- **Validation:** 
  - Must be positive
  - Less than half the stock's size when the tool stays inside the stock
  - The program can't be saved or run with no tool, or with the touch probe, loaded

### 2.2 Stock Geometry

#### Rectangular Stock
**Shape Type** (`stockShape`)
- **Type:** Enum
- **Values:** `rectangular`, `circular`
- **Default:** `rectangular`

**X Dimension** (`stockX`)
- **Type:** Number (mm)
- **Range:** 1mm - 1000mm
- **Required:** Yes (for rectangular)
- **Purpose:** Stock width along X axis

**Y Dimension** (`stockY`)
- **Type:** Number (mm)
- **Range:** 1mm - 1000mm
- **Required:** Yes (for rectangular)
- **Purpose:** Stock depth along Y axis

**Origin Position** (`originPosition`)
- **Type:** Enum
- **Values:** 
  - `front-left` (X min, Y max)
  - `front-center` (X center, Y max)
  - `front-right` (X max, Y max)
  - `center-left` (X min, Y center)
  - `center-center` (X center, Y center)
  - `center-right` (X max, Y center)
  - `back-left` (X min, Y min)
  - `back-center` (X center, Y min)
  - `back-right` (X max, Y min)
- **Default:** `front-left`
- **Purpose:** Defines stock coordinate reference point relative to current WCS origin

#### Circular Stock
**Diameter/Radius** (`stockDiameter`)
- **Type:** Number (mm)
- **Range:** 1mm - 500mm
- **Required:** Yes (for circular)
- **Purpose:** Circular stock size
- **Note:** Can input as diameter or radius with toggle

**Origin Constraint** (`circularOrigin`)
- **Type:** Fixed
- **Value:** `center-center` (always)
- **Purpose:** Circular stock must be centered on WCS origin

### 2.3 Facing Pattern

**Pattern Type** (`facingPattern`)
- **Type:** Enum
- **Values:** 
  - `rectilinear` - Parallel passes back and forth
  - `zigzag` - Continuous alternating direction passes
  - `spiral` - Spiraling from outside to inside or vice versa
- **Default:** `zigzag`

**Pattern Angle** (`patternAngle`)
- **Type:** Number (degrees)
- **Range:** 0° - 360°
- **Default:** 0° (aligned with X axis)
- **Purpose:** Rotates facing pattern relative to stock orientation
- **Common Values:** 0°, 45°, 90° for different cutting strategies

**Milling Direction** (`millingDirection`)
- **Type:** Enum
- **Values:**
  - `climb` - The material is on the tool's right as it travels (recommended for most materials)
  - `conventional` - The material is on the tool's left
- **Default:** `climb`
- **Purpose:** Controls cutting direction relative to tool rotation
- **Benefits:**
  - **Climb milling:** Better surface finish, reduced tool wear, less heat buildup
  - **Conventional milling:** Better for machines with backlash, more forgiving for soft materials
- **Note:** Assumes a clockwise spindle (`M3`), which is what the program starts. Zigzag alternates between the two, so the panel doesn't offer it there.

### 2.4 Cutting Parameters

**Stepover** (`stepover`)
- **Type:** Number (mm or %)
- **Range:** 0.1mm - tool diameter
- **Default:** 75% of tool diameter
- **Purpose:** Lateral distance between adjacent passes
- **Note:** Can be specified as absolute mm or percentage of tool diameter
- **Validation:** Must be less than tool diameter

**Stepdown** (`stepdown`)
- **Type:** Number (mm)
- **Range:** 0.01mm - 10mm
- **Default:** 1mm
- **Purpose:** Depth of cut per Z level pass
- **Validation:** Must be positive

**Z Offset** (`zOffset`)
- **Type:** Number (mm)
- **Range:** -100mm to +100mm
- **Default:** 0mm
- **Purpose:** Starting Z height offset from current WCS Z origin
- **Note:** Positive values start above origin, negative below

**Total Depth** (`totalDepth`)
- **Type:** Number (mm)
- **Range:** 0.01mm - 100mm
- **Default:** 1mm
- **Purpose:** Total material to remove (calculated from zOffset)
- **Validation:** Must be positive

**Run off the edges of the stock** (`clearStockExit`)
- **Type:** Boolean
- **Default:** `true`
- **Behavior:**
  - When `true`: The tool's centre goes a tool radius + 1mm past each edge, so it plunges and turns clear of the stock and the whole face is cut
  - When `false`: The tool stays inside the edges. It plunges into the stock, and a round tool leaves the corners and small scallops between the ends of the passes
- **Considerations:**
  - Keep clamps clear of the tool's path past the edges
  - RRF stops the job if the path leaves the machine's limits

**Safe Z Height** (`safeZHeight`)
- **Type:** Number (mm)
- **Range:** 0mm - 100mm above the stock top
- **Default:** 5mm
- **Purpose:** Clearance height for rapid moves and retracts between passes
- **Behavior:** Height above the stock top (zOffset + safeZHeight), at every depth. It isn't lowered with the cut: a rapid could then run into stock that's still uncut.
- **Validation:** Must be positive and sufficient to clear fixtures

**Finishing Pass** (`finishingPass`)
- **Type:** Boolean
- **Default:** `false`
- **Purpose:** Enables an additional finishing pass after roughing passes complete
- **Benefits:**
  - Better surface finish with reduced stepdown
  - Removes remaining material from previous passes
  - Can use different feed rates for better quality
  - Compensates for tool deflection
- **Note:** Runs after all roughing Z levels complete

**Finishing Pass Height** (`finishingPassHeight`)
- **Type:** Number (mm)
- **Range:** 0.01mm - 5mm
- **Default:** 0.2mm
- **Purpose:** Amount of material left for finishing pass
- **Behavior:** Final pass removes this amount from the bottom surface
- **Validation:** Must be less than stepdown value
- **Note:** Only active when finishingPass is enabled

**Finishing Pass Offset** (`finishingPassOffset`)
- **Type:** Number (mm)
- **Default:** Half the tool radius
- **Purpose:** Moves the finishing passes sideways, so that they don't follow the roughing passes
- **Behavior:** The passes shift across the cut and another one is added where needed, so the whole face is still cut. A spiral is turned by the same amount instead.
- **Note:** Only active when finishingPass is enabled

### 2.5 Feed, Speed and Coolant

**Horizontal Feed Rate** (`feedRateXY`)
- **Type:** Number (mm/min)
- **Range:** Dynamic - read from `move.axes[].maxFeedrate` in object model
- **Default:** 1000 mm/min (or minimum of axis max feed rates)
- **Purpose:** Feed rate for XY cutting moves
- **Validation:** Must not exceed minimum of X and Y axis maximum feed rates

**Vertical Feed Rate** (`feedRateZ`)
- **Type:** Number (mm/min)
- **Range:** Dynamic - read from `move.axes[2].maxFeedrate` in object model (Z axis)
- **Default:** 300 mm/min (or 50% of Z axis max feed rate)
- **Purpose:** Feed rate for Z plunge/ramp moves
- **Validation:** Must not exceed Z axis maximum feed rate

**Spindle Speed** (`spindleSpeed`)
- **Type:** Number (RPM)
- **Range:** Dynamic - read from `spindles[nxtSpindleID].min` to `spindles[nxtSpindleID].max` in object model
- **Default:** 10000 RPM (or midpoint of spindle range)
- **Purpose:** Spindle RPM during operation
- **Validation:** Must be within configured spindle's min/max range
- **Note:** Range determined by `global.nxtSpindleID` setting

**Coolant** (`coolant`)
- **Type:** Enum
- **Values:** `off`, `air` (`M7.1`), `mist` (`M7`), `flood` (`M8`); only the outputs set up on the Configuration tab are listed
- **Default:** `off`
- **Purpose:** Turns on once the spindle is running, and off (`M9`) after the last cut

---

## 3. Toolpath Generation Algorithms

### 3.1 Coordinate System Transformation

All calculations are performed in a normalized coordinate space and transformed to machine coordinates at generation time.

**Stock Coordinate System:**
- Origin at specified `originPosition`
- X+ to the right
- Y+ away from operator (into machine)
- Z+ upward

**Transformation Pipeline:**
1. Generate toolpath in stock coordinates (0,0 at origin position)
2. Apply pattern rotation if `patternAngle` != 0
3. Translate to current WCS position
4. Apply tool radius compensation
5. Generate G-code with absolute coordinates

### 3.2 Passes

`ui/src/utils/toolpathPatterns.ts` builds all three patterns from the stock and the region the tool's centre may move in (see *Run off the edges of the stock*). `dist/check-stock-prep.mjs` simulates the finished G-code for every combination: whole face cut, no rapid through stock, no plunge into it, and the right milling direction.

- **Stepover:** passes are `toolRadius * 2 * (stepover / 100)` apart, and the first takes the same width as the rest. They go on until the tool's edge is at least 1 mm past the far edge, so stock a little bigger than the size entered doesn't keep a strip. Staying inside the stock, there is also a pass along each edge.
- **Angle:** the passes are laid out at the pattern angle and clipped to the region, not rotated as a block, so any angle covers the whole face.
- **Rectilinear:** every pass goes the same way, with a retract between them.
- **Zigzag:** back and forth without lifting. The joins follow the edge of the region: straight lines for rectangular stock, arcs for round stock.
- **Spiral:** an Archimedean spiral of straight segments around the stock's centre, to half a tool radius from the middle. On rectangular stock the parts outside the region are skipped with a rapid at cutting height along the region's edge, 1 mm clear of the stock. Staying inside the stock, the tool lifts for them instead. Inside out has to plunge into the middle, so it needs a centre-cutting tool.

### 3.3 Z Levels

- Roughing levels go down by `stepdown` from `zOffset` to `totalDepth`, less `finishingPassHeight` when there is a finishing pass.
- The finishing pass, if any, is one more level at `totalDepth`.
- Between passes and levels the tool returns to `zOffset + safeZHeight`.

---

## 4. G-code Generation

### 4.1 G-code Structure

```gcode
; nxt Stock Preparation - Generated Facing Operation
; (stock, pattern, tool, feeds)

G21 ; Metric units
G90 ; Absolute positioning
G94 ; Feed rate per minute

; Setup
G53 G0 Z{move.axes[2].max} ; Raise Z
G54 ; The active WCS (G54 to G59.3)
M5011 ; Probed rotation for this WCS, if any
T3 ; The loaded tool
M3.9 S10000 ; Start spindle and wait
M7 ; Mist on (only with a coolant chosen, as is M9 below)
G0 X47 Y1.2 ; Above the first cut, with Z still raised

; Roughing level 1: Z-1
G0 X47 Y1.2 Z5 ; Safe height above the stock top
G1 X47 Y1.2 Z-1 F300
G1 X-7 Y1.2 Z-1 F1000
; ...
G0 X-7 Y15.6 Z5

; Cleanup
G0 Z5
M9 ; Coolant off
M5.9 ; Stop spindle
G27 ; Park: raise Z fully, then move the table to its park position
```

The first XY move comes before Z goes down because a tool change leaves the machine parked over the toolsetter. The post-processors do the same.

The program is saved in `0:/gcodes/` and started with `M32`, so it runs as a job: pausing and DWC's job page work.

### 4.2 Safety Features

**Pre-Operation Checks:**
- Verify all axes are homed
- Confirm tool is selected and radius is known
- Verify WCS is set and valid
- Check that stock dimensions fit within machine limits
- Validate all parameters are within safe ranges

**During Operation:**
- Use M3.9/M5.9 wrappers for spindle control (includes safety confirmations)
- Maintain minimum safe Z height between passes
- Avoid rapid moves while tool is in material
- Use appropriate feed rates for material type

**Post-Operation:**
- Always park machine (G27)
- Stop spindle before program end
- Provide completion confirmation via M291

### 4.3 G-code Optimization

**Efficiency Improvements:**
- Minimize Z retracts (use zigzag over rectilinear when possible)
- Combine adjacent collinear moves
- Remove redundant positioning moves
- Use G0 rapids for positioning, G1 for cutting
- Optimize move order to minimize travel distance

**Arc Support:**
For spiral patterns and circular stock:
- Use G2/G3 arc commands where beneficial
- Fall back to linear interpolation for complex curves
- Ensure arc center point accuracy

---

## 5. Visualization System

### 5.1 Rendering Technology Choice

**SVG Rendering (Recommended for Initial Implementation):**
- **Pros:**
  - Simple to implement
  - Good browser support
  - Easy debugging
  - Scales perfectly
  - Low overhead for moderate complexity
- **Cons:**
  - Performance degrades with very complex toolpaths (>10k points)
  - Limited 3D visualization

**WebGL/Three.js (Future Enhancement):**
- **Pros:**
  - Excellent performance for complex toolpaths
  - True 3D visualization
  - Can show multi-pass Z levels
  - Interactive rotation/zoom
- **Cons:**
  - More complex implementation
  - Larger dependency footprint
  - May require fallback for older browsers

**Initial Implementation:** SVG rendering with architecture designed to support WebGL upgrade in the future.

### 5.2 SVG Visualization Design

**Viewport Setup:**
- Aspect ratio matches stock dimensions
- Auto-scaling to fit available UI space
- Minimum size: 400x400px
- Maximum size: 800x600px (responsive)

**Visual Elements:**

**Stock Boundary:**
```svg
<rect x="0" y="0" width="[stockX]" height="[stockY]" 
      fill="none" stroke="#888888" stroke-width="2"/>
<!-- OR for circular: -->
<circle cx="[centerX]" cy="[centerY]" r="[radius]"
        fill="none" stroke="#888888" stroke-width="2"/>
```

**WCS Origin Indicator:** a red mark at X0 Y0, with arrows for +X and +Y. The line under the preview names the active WCS.

**Toolpath:**
```svg
<polyline points="[x1],[y1] [x2],[y2] [x3],[y3]..."
          fill="none" stroke="#2196F3" stroke-width="2"
          stroke-linecap="round" stroke-linejoin="round"/>
```

**Tool Indicator (current position during simulation):**
```svg
<circle cx="[currentX]" cy="[currentY]" r="[toolRadius]"
        fill="rgba(33, 150, 243, 0.3)" stroke="#2196F3" stroke-width="1"/>
```

### 5.3 Visualization Features

**Static Preview:**
- Display complete toolpath for one Z level
- Show tool boundary compensation
- Highlight start point (green) and end point (red)
- Show cutting direction with arrows at regular intervals

**Interactive Features:**
- Pan: Click and drag to move view
- Zoom: Scroll wheel or pinch to zoom in/out
- Reset view button to return to auto-fit
- Toggle grid overlay for dimension reference

**Animation (Optional Enhancement):**
- Play/pause button to animate tool movement
- Speed slider (1x to 10x)
- Progress indicator showing percentage complete
- Estimated time display

**Multi-Level View (Future):**
- Slider to select which Z level to display
- 3D isometric view showing all Z levels
- Color coding by Z depth

### 5.4 Real-time Update

**Reactive Rendering:**
```javascript
watch: {
  toolRadius: 'regenerateToolpath',
  stockX: 'regenerateToolpath',
  stockY: 'regenerateToolpath',
  stockShape: 'regenerateToolpath',
  facingPattern: 'regenerateToolpath',
  patternAngle: 'regenerateToolpath',
  millingDirection: 'regenerateToolpath',
  stepover: 'regenerateToolpath',
  safeZHeight: 'regenerateToolpath',
  clearStockExit: 'regenerateToolpath',
  finishingPass: 'regenerateToolpath',
  finishingPassHeight: 'regenerateToolpath',
  finishingPassOffset: 'regenerateToolpath'
},
methods: {
  regenerateToolpath() {
    // Debounce to avoid excessive recalculation
    clearTimeout(this.regenerateTimer);
    this.regenerateTimer = setTimeout(() => {
      this.toolpath = this.generateToolpath();
      this.renderSVG();
    }, 250);
  }
}
```

**Performance Optimization:**
- Debounce input changes (250ms delay)
- Only recalculate affected components
- Use requestAnimationFrame for smooth animation
- Limit point density for preview (can be full resolution for actual G-code)

---

## 6. UI/UX Design

### 6.1 Component Structure

**Main Component: `StockPreparationPanel.vue`**

Layout structure:
```
┌─────────────────────────────────────────────┐
│ Stock Preparation                           │
├─────────────────────────────────────────────┤
│ [Step 1: Setup] [Step 2: Preview & Run]    │
├─────────────────────────────────────────────┤
│                                             │
│  Step Content Area                          │
│                                             │
│                                             │
└─────────────────────────────────────────────┘
```

### 6.2 Step 1: Setup

**Section 1: Tool Configuration**
```
Tool Configuration
┌─────────────────────────────────────────┐
│ Current Tool: T1 - 6mm End Mill        │
│ Tool Radius: [6.0] mm                   │
│ [✓] Use current tool radius             │
└─────────────────────────────────────────┘
```

**Section 2: Stock Geometry**
```
Stock Geometry
┌─────────────────────────────────────────┐
│ Shape: ● Rectangular  ○ Circular        │
│                                         │
│ [If Rectangular:]                       │
│   X Dimension: [100.0] mm               │
│   Y Dimension: [75.0] mm                │
│   Origin Position: [Front Left ▼]      │
│                                         │
│ [If Circular:]                          │
│   Diameter: [100.0] mm                  │
│   ● Diameter  ○ Radius                  │
│   Origin: Center (fixed)                │
└─────────────────────────────────────────┘
```

**Section 3: Facing Pattern**
```
Facing Pattern
┌─────────────────────────────────────────┐
│ Pattern: [Zigzag ▼]                     │
│   Options: Rectilinear, Zigzag, Spiral  │
│ Angle: [0]° ═══●═══ [slider 0-360]     │
│                                         │
│ Milling: ● Climb  ○ Conventional        │
└─────────────────────────────────────────┘
```

**Section 4: Cutting Parameters**
```
Cutting Parameters
┌─────────────────────────────────────────┐
│ Stepover: [4.5] mm (75%) ═══●═══        │
│ Stepdown: [1.0] mm                      │
│ Total Depth: [2.0] mm                   │
│ Z Offset: [0.0] mm                      │
│ Safe Z Height: [5.0] mm                 │
│                                         │
│ [✓] Clear Stock Exit                    │
│     (Tool exits stock completely)       │
│                                         │
│ [✓] Finishing Pass                      │
│     Finishing Height: [0.2] mm          │
│     Finishing Offset: [0.0] mm          │
└─────────────────────────────────────────┘
```

**Section 5: Feed, Speed and Coolant**
```
Feed, Speed and Coolant
┌─────────────────────────────────────────┐
│ Horizontal Feed: [1000] mm/min          │
│ Vertical Feed: [300] mm/min             │
│ Spindle Speed: [10000] RPM              │
│ Coolant: [Off ▼]                        │
└─────────────────────────────────────────┘
```

**Action Buttons:**
```
┌─────────────────────────────────────────┐
│  [Generate Preview & G-code →]          │
└─────────────────────────────────────────┘
```

### 6.3 Step 2: Preview & Run

**Layout:**
```
┌─────────────────────────────────────────┐
│ Toolpath Preview                        │
├─────────────────────────────────────────┤
│                                         │
│       [SVG Visualization Area]          │
│                                         │
│                                         │
├─────────────────────────────────────────┤
│ Statistics:                             │
│   Roughing Passes: 10                   │
│   Finishing Pass: Yes (0.2mm)           │
│   Total Distance: 1,234.5 mm            │
│   Est. Time: 5 min 23 sec               │
│   Material Removed: 15.0 cm³            │
├─────────────────────────────────────────┤
│ View Controls:                          │
│ [Reset View] [Toggle Grid] [Zoom In]    │
│ [Zoom Out]                              │
│                                         │
│ Z Level: [1] ═══●═══ (of 2 levels)     │
├─────────────────────────────────────────┤
│ G-code Preview (expandable):            │
│ ▼ Show G-code (1,234 lines)            │
│ ┌─────────────────────────────────────┐ │
│ │ ; nxt Stock Preparation           │ │
│ │ ; Stock: Rectangular 100x75mm      │ │
│ │ ; Pattern: Zigzag at 0°            │ │
│ │ G21                                │ │
│ │ G90                                │ │
│ │ M3.9 S10000                        │ │
│ │ ...                                │ │
│ │ [Scrollable code area]             │ │
│ └─────────────────────────────────────┘ │
├─────────────────────────────────────────┤
│ File Management:                        │
│ Filename: [stock-prep-001.gcode]        │
│ Save Location: [/gcodes/ ▼]            │
│                                         │
│ [💾 Save as File]  [▶ Run Immediately] │
└─────────────────────────────────────────┘
```

**Action Buttons:**
```
┌─────────────────────────────────────────┐
│ [← Back to Setup]         [Close Panel] │
└─────────────────────────────────────────┘
```

### 6.4 Validation and Error Handling

**Input Validation:**
- Real-time validation as user types
- Red border + error message for invalid values
- Disable "Generate Preview" until all inputs valid
- Show warning icon next to problematic fields

**Error Messages:**
```
⚠ Tool radius exceeds stock dimensions
⚠ Stepover must be less than tool diameter  
⚠ Total depth must be positive
⚠ Feed rate below recommended minimum (500 mm/min)
⚠ Spindle speed above maximum (check your machine)
⚠ Finishing pass height must be less than stepdown value
⚠ Finishing pass height must be less than total depth
```

**Warnings (non-blocking):**
```
ℹ Pattern angle is not a multiple of 45°
ℹ High stepdown may cause excessive tool load
ℹ Consider reducing spindle speed for harder materials
ℹ Clear Stock Exit enabled - verify adequate clearance around stock
ℹ Clear Stock Exit may increase cycle time significantly
ℹ Finishing pass enabled - cycle time will increase
ℹ Finishing pass removes only [X]mm - consider adjusting height
```

### 6.5 Responsive Design

**Note:** Follow Duet Web Control's Vuetify breakpoints for consistency with the existing UI.

**Vuetify Breakpoints (DWC Standard):**
- **xs:** <600px (extra small / mobile)
- **sm:** 600px - 960px (small / tablet portrait)
- **md:** 960px - 1264px (medium / tablet landscape)
- **lg:** 1264px - 1904px (large / desktop)
- **xl:** >1904px (extra large / wide desktop)

**Large Screens (lg and up: ≥1264px):**
- Side-by-side layout: Setup on left, Preview on right
- Full-sized visualization
- All controls visible simultaneously
- G-code preview collapsible to save space

**Medium Screens (md: 960px - 1264px):**
- Two-step interface (tabs/buttons to switch between steps)
- Visualization scales proportionally
- Collapsed control groups with expand/collapse
- G-code preview collapsed by default

**Small Screens (sm and down: <960px):**
- Fully stacked vertical layout
- Visualization scales to screen width
- Simplified controls with essential parameters only
- "Advanced" section for additional parameters
- G-code preview hidden by default with show/hide button

---

## 7. Implementation Components

### 7.1: Backend - Toolpath Generation

**Tasks:**
1. Create toolpath generation utilities in `ui/src/utils/toolpath.ts`
2. Implement rectilinear pattern generator
3. Implement zigzag pattern generator
4. Implement spiral pattern generator
5. Create coordinate transformation functions
6. Add circular stock boundary clipping
7. Implement Z level management
8. Add comprehensive unit tests for algorithms

**Deliverables:**
- `toolpath.ts` with all generation functions
- `toolpath.test.ts` with test coverage
- Documentation of algorithm implementations

### 7.2: UI Component - Basic Structure

**Tasks:**
1. Create `StockPreparationPanel.vue` component
2. Implement two-step interface structure (Setup and Preview/Run steps)
3. Create Setup step with all input fields
4. Add form validation logic
5. Integrate with nxt store for current tool/WCS
6. Add input field change handlers
7. Create computed properties for validation state

**Deliverables:**
- Working Setup step with all inputs
- Validation feedback system
- Integration with machine state

### 7.3: Visualization - SVG Rendering

**Tasks:**
1. Create `ToolpathPreview.vue` component
2. Implement SVG viewport with auto-scaling
3. Add stock boundary rendering
4. Add toolpath rendering
5. Implement WCS origin indicator
6. Add zoom and pan controls
7. Create reset view functionality
8. Add grid overlay toggle
9. Integrate G-code preview with collapsible display

**Deliverables:**
- Working Preview & Run step with SVG visualization
- Interactive view controls
- Responsive scaling
- Collapsible G-code display

### 7.4: G-code Generation

**Tasks:**
1. Create G-code generator in `ui/src/utils/gcode.ts`
2. Implement header/footer generation
3. Add setup section generation
4. Implement cutting move generation from toolpath
5. Add Z level iteration logic
6. Implement lead-in/lead-out moves
7. Add safety features (M3.9/M5.9 wrappers)
8. Create G-code preview component

**Deliverables:**
- `gcode.ts` generator utility
- G-code preview display
- Complete G-code output with safety features

### 7.5: File Management & Execution

**Tasks:**
1. Integrate with RRF file upload API
2. Add filename input and validation
3. Implement "Save as File" functionality
4. Implement "Run Immediately" functionality
5. Add error handling for file operations
6. Echo completion message to DWC console log

**Note:** Progress tracking during execution is handled by RRF's job view - no separate progress indicator needed.

### 7.6: Testing & Refinement

**Tasks:**
1. End-to-end testing with real machine
2. Validate generated toolpaths
3. Test all pattern types and parameters
4. Verify G-code safety features
5. Performance testing with complex toolpaths
6. UI/UX refinement based on user feedback
7. Documentation updates

**Deliverables:**
- Tested, production-ready feature
- Updated documentation
- User guide additions

---

## 8. Future Enhancements

### Future Enhancements

**Advanced Toolpath Features:**
- Multiple tools support (roughing + finishing passes with different tools)
- Adaptive stepover based on remaining material
- Rest machining for areas missed by previous tool

**Material Database:**
- Material type selection (aluminum, steel, plastic, wood, etc.)
- Automatic feed and speed calculation
- Tool coating consideration (uncoated, TiN, TiAlN, etc.)
- Number of flutes input
- Chip load calculation and recommendation

**Advanced Patterns:**
- Trochoidal milling for difficult materials
- Adaptive clearing strategies

**Measurement Integration:**
- Auto-detect stock dimensions using probing
- Verify stock placement before operation
- Post-operation verification (measure result)
- Report actual material removed

**Advanced G-code Options:**
- High-speed machining (G5 or G5.1 for smoothing)
- Dynamic feed rate adjustment
- Corner rounding control
- Arc fitting for smoother motion
- Lookahead optimization hints

---

## 9. Technical Considerations

### 9.1 Performance

**Target Performance:**
- Toolpath generation: <500ms for typical operations
- SVG rendering: <200ms for toolpaths up to 5000 points
- UI responsiveness: 60fps during input changes
- G-code generation: <1000ms for complete program

**Optimization Strategies:**
- Implement progressive rendering for complex toolpaths
- Cache computed toolpaths until parameters change
- Use virtual scrolling for long G-code preview
- Debounce input changes to reduce recalculation

**Note on Web Workers:** Only consider if DWC already uses them for heavy computation. Otherwise, keep toolpath generation in the UI thread for simplicity.

### 9.2 Memory Constraints

**Typical Toolpath Complexity:**
- Simple facing: ~500-2000 points
- Complex multi-level: ~10,000-50,000 points
- Memory per point: ~40 bytes (x, y, z, feed, type)
- Total memory: 400KB - 2MB (acceptable)

**Memory Management:**
- Release previous toolpath when generating new
- Use typed arrays for point storage (Float32Array)
- Implement toolpath simplification for preview
- Full resolution only for final G-code generation

### 9.3 Browser Compatibility

**Minimum Requirements:**
- ES6 support (Chrome 51+, Firefox 54+, Safari 10+, Edge 15+)
- SVG 1.1 support (all modern browsers)
- Web Workers (for performance)
- File API (for G-code download)

**Fallback Strategies:**
- Detect Web Worker support, fallback to main thread
- SVG preferred, Canvas fallback if needed
- Progressive enhancement for advanced features

### 9.4 Integration Points

- Loaded tool: `state.currentTool`; its radius: `global.nxtTT[tool][0]` (RRF does not store tool radius)
- Active WCS: `move.motionSystems[0].workplaceNumber`
- Spindle limits: `spindles[global.nxtSpindleID]`
- Saving: DWC's own upload (`machine/upload` in `ui/src/compat/dwcStore.ts`), which works standalone and with an SBC
- Running: `M32`, only when the machine is idle and homed
- What blocks saving and running: `ui/src/utils/stockPreparationJob.ts`

---

## 10. Testing Strategy

### 10.1 Unit Tests

**Toolpath Generation:**
- Test each pattern type with known inputs
- Verify boundary compensation
- Validate coordinate transformations
- Test circular clipping
- Verify Z level calculations

**G-code Generation:**
- Verify correct command syntax
- Validate move sequences
- Check safety feature inclusion
- Test parameter substitution

### 10.2 Integration Tests

**UI Components:**
- Test input validation
- Verify reactive updates
- Test step navigation (Setup to Preview & Run)
- Validate error display

**File Operations:**
- Test file save success/failure
- Verify G-code upload
- Test immediate execution

### 10.3 End-to-End Tests

**Manual Testing Checklist:**
- [ ] Generate rectilinear pattern
- [ ] Generate zigzag pattern
- [ ] Generate spiral pattern
- [ ] Test with rectangular stock
- [ ] Test with circular stock
- [ ] Verify all origin positions
- [ ] Test pattern rotation (0°, 45°, 90°)
- [ ] Save G-code file
- [ ] Run G-code immediately
- [ ] Verify safety features trigger (M3.9/M5.9)
- [ ] Test with real machine (air cut)
- [ ] Test with real material (soft material first)

### 10.4 Validation Tests

**Toolpath Accuracy:**
- Measure actual stock dimensions after facing
- Verify surface flatness
- Check corner accuracy
- Validate material removal amount

**G-code Compliance:**
- Parse with G-code validator
- Verify syntax correctness
- Check coordinate limits
- Validate move sequences

---

## 11. Documentation Requirements

### 11.1 User Documentation

**Quick Start Guide:**
- How to access Stock Preparation panel
- Basic parameter setup
- Generating and previewing toolpaths
- Running a facing operation

**Parameter Reference:**
- Detailed explanation of each input
- Recommended values for common scenarios
- Pattern type comparison and selection guide
- Feed and speed guidelines

**Troubleshooting:**
- Common error messages and solutions
- Performance issues and fixes
- Visualization problems
- G-code execution issues

### 11.2 Developer Documentation

**Architecture Overview:**
- Component structure
- Data flow diagram
- Algorithm implementations
- Integration points

**API Reference:**
- Toolpath generation functions
- G-code generator API
- Component props and events
- Store integration methods

**Contributing Guide:**
- How to add new pattern types
- Testing requirements
- Code style guidelines
- Pull request process

---

## 12. Success Criteria

### Minimum Viable Product (MVP)

- [ ] All input fields functional with validation
- [ ] Rectilinear and zigzag patterns implemented
- [ ] SVG preview displays toolpath accurately
- [ ] G-code generation produces valid output
- [ ] File save functionality works
- [ ] Run immediately functionality works
- [ ] Safety features (M3.9/M5.9) included
- [ ] Basic error handling implemented
- [ ] Responsive UI works on desktop
- [ ] Documentation created

### Full Feature Set

- [ ] All three pattern types (rectilinear, zigzag, spiral)
- [ ] Both stock shapes (rectangular, circular)
- [ ] All origin positions supported
- [ ] Pattern rotation works correctly
- [ ] Interactive visualization (zoom, pan)
- [ ] Statistics display (time, distance, etc.)
- [ ] Multi-level Z preview
- [ ] Mobile-responsive design
- [ ] Comprehensive testing completed
- [ ] Performance targets met

### Quality Benchmarks

- [ ] Zero critical bugs
- [ ] All unit tests passing (>90% coverage)
- [ ] Integration tests passing
- [ ] End-to-end testing with real machine successful
- [ ] User feedback positive
- [ ] Documentation complete and clear
- [ ] Performance within targets
- [ ] Code review approved

---

## 13. Risk Assessment

### Technical Risks

**Toolpath Generation Complexity:**
- **Risk:** Algorithms may be more complex than anticipated
- **Mitigation:** Start with simple patterns, iterate to complex
- **Fallback:** Reduce pattern options in MVP

**Performance Issues:**
- **Risk:** Complex toolpaths may cause UI lag
- **Mitigation:** Use Web Workers, implement progressive rendering
- **Fallback:** Limit toolpath complexity, simplify preview

**Browser Compatibility:**
- **Risk:** Older browsers may not support required features
- **Mitigation:** Use polyfills, provide fallbacks
- **Fallback:** Require modern browser, document requirements

### Integration Risks

**RRF API Changes:**
- **Risk:** File upload API may change or be unavailable
- **Mitigation:** Abstract API calls, implement adapter pattern
- **Fallback:** Manual G-code copy/paste option

**Store State Management:**
- **Risk:** Machine state may not be available or accurate
- **Mitigation:** Validate all state reads, provide manual overrides
- **Fallback:** Manual input for all parameters

### User Experience Risks

**Complexity Overload:**
- **Risk:** Too many parameters may confuse users
- **Mitigation:** Provide presets, sane defaults, progressive disclosure
- **Fallback:** Simplified UI with "Advanced" section

**Preview Accuracy:**
- **Risk:** Preview may not match actual machine behavior
- **Mitigation:** Extensive testing, clear disclaimers
- **Fallback:** Provide warning about preview limitations

---

## Conclusion

The Stock Preparation UI represents a significant enhancement to nxt, providing operators with a powerful, integrated tool for common facing operations. By following this comprehensive implementation approach, we can deliver a feature that is:

1. **User-Friendly:** Intuitive interface with visual feedback
2. **Powerful:** Flexible pattern types and parameter control
3. **Safe:** Integrated safety features and validation
4. **Performant:** Optimized for responsive UI and fast generation
5. **Extensible:** Architecture supports future enhancements

The detailed technical specifications provide clear guidance for development, while the success criteria and risk assessment help manage expectations and provide contingency plans.

This feature will significantly improve the nxt user experience and reduce dependency on external CAM software for basic stock preparation operations.
