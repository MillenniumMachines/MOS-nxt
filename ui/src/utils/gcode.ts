/**
 * G-code Generation Utilities
 *
 * Generates G-code from toolpath data for stock preparation operations.
 * Includes safety features and proper header/footer structure.
 */

import { ToolpathPoint, ToolpathGenerationParams, calculateZLevels } from './toolpath'

/**
 * Format a number for G-code output
 */
function formatNumber(value: number, decimals: number = 4): string {
  return value.toFixed(decimals)
}

/**
 * Generate G-code header
 */
function generateHeader(params: ToolpathGenerationParams, currentTool: number): string {
  const { stock, cutting, pattern, feeds } = params

  const lines: string[] = []

  lines.push('; nxt Stock Preparation - Generated Facing Operation')

  if (stock.shape === 'rectangular') {
    lines.push(`; Stock: Rectangular ${formatNumber(stock.x || 0)}x${formatNumber(stock.y || 0)}mm`)
  } else {
    lines.push(`; Stock: Circular D${formatNumber(stock.diameter || 0)}mm`)
  }

  lines.push(`; Pattern: ${pattern.type} at ${pattern.angle}°`)
  lines.push(`; Tool: T${currentTool} R${formatNumber(cutting.toolRadius)}mm`)
  lines.push(`; Feed: XY=${formatNumber(feeds.xy, 0)} Z=${formatNumber(feeds.z, 0)} mm/min`)
  lines.push(`; Spindle: ${formatNumber(feeds.spindleSpeed, 0)} RPM`)
  lines.push('')
  lines.push('G21 ; Metric units')
  lines.push('G90 ; Absolute positioning')
  lines.push('G94 ; Feed rate per minute')
  lines.push('')

  return lines.join('\n')
}

const COOLANT_ON = { air: 'M7.1 ; Air blast on', mist: 'M7 ; Mist on', flood: 'M8 ; Flood on' }

/** G54 to G59, then G59.1 to G59.3 for workplaces 7 to 9. */
function wcsCode(workplace: number): string {
  return workplace <= 6 ? `G${53 + workplace}` : `G59.${workplace - 6}`
}

/**
 * Generate G-code setup section, in the order nxt's post-processors use
 */
function generateSetup(
  currentTool: number,
  { spindleSpeed, coolant }: ToolpathGenerationParams['feeds'],
  workplace: number,
  firstPoint: ToolpathPoint | undefined
): string {
  const lines: string[] = []

  lines.push('; Setup')
  lines.push('G53 G0 Z{move.axes[2].max} ; Raise Z')
  lines.push(`${wcsCode(workplace)} ; Use WCS ${workplace}`)
  lines.push('M5011 ; Probed rotation for this WCS, if any')
  lines.push(`T${currentTool} ; Changes tool only if another one is loaded`)
  lines.push(`M3.9 S${formatNumber(spindleSpeed, 0)} ; Start spindle and wait`)
  if (coolant !== 'off') lines.push(COOLANT_ON[coolant])
  if (firstPoint) {
    // Before Z comes down: after a tool change the machine is parked over the toolsetter
    lines.push(`G0 X${formatNumber(firstPoint.x)} Y${formatNumber(firstPoint.y)} ; Above the first cut, with Z still raised`)
  }
  lines.push('')

  return lines.join('\n')
}

/**
 * Generate cutting moves for a single Z level
 */
function generateCuttingMoves(
  points: ToolpathPoint[],
  depth: number,
  levelIndex: number,
  isFinishing: boolean
): string {
  if (points.length === 0) {
    return ''
  }

  const lines: string[] = []
  const passType = isFinishing ? 'Finishing pass' : `Roughing level ${levelIndex + 1}`
  lines.push(`; ${passType}: Z${formatNumber(depth)}`)

  let lastCommandType: string | null = null
  let lastFeedRate: number | null = null

  let lastPrintedComment: string | null = null
  for (const point of points) {
    if (point.comment && point.comment !== lastPrintedComment) {
      lines.push(`; ${point.comment}`)
      lastPrintedComment = point.comment
    }
    const { x, y } = point

    let currentCommand = ''

    if (point.type === 'rapid') {
      currentCommand = 'G0'
      // G0 doesn't use feed rate, but track command type change
      if (lastCommandType !== 'G0') {
        lastCommandType = 'G0'
        lastFeedRate = null  // Reset feed rate tracking on command type change
      }
      lines.push(`G0 X${formatNumber(x)} Y${formatNumber(y)} Z${formatNumber(point.z)}`)
    } else if (point.type === 'arc') {
      // Arc interpolation (G2 for CW, G3 for CCW)
      currentCommand = point.clockwise ? 'G2' : 'G3'
      const iParam = point.i !== undefined ? ` I${formatNumber(point.i)}` : ''
      const jParam = point.j !== undefined ? ` J${formatNumber(point.j)}` : ''

      // Only output feed rate if command type changed or feed rate changed
      let feedPart = ''
      if (lastCommandType !== currentCommand || lastFeedRate !== point.feedRate) {
        if (point.feedRate > 0) {
          feedPart = ` F${formatNumber(point.feedRate, 0)}`
          lastFeedRate = point.feedRate
        }
      }
      lastCommandType = currentCommand

      lines.push(`${currentCommand} X${formatNumber(x)} Y${formatNumber(y)} Z${formatNumber(point.z)}${iParam}${jParam}${feedPart}`)
    } else {
      // Linear interpolation (G1)
      currentCommand = 'G1'

      // Only output feed rate if command type changed or feed rate changed
      let feedPart = ''
      if (lastCommandType !== currentCommand || lastFeedRate !== point.feedRate) {
        if (point.feedRate > 0) {
          feedPart = ` F${formatNumber(point.feedRate, 0)}`
          lastFeedRate = point.feedRate
        }
      }
      lastCommandType = currentCommand

      lines.push(`G1 X${formatNumber(x)} Y${formatNumber(y)} Z${formatNumber(point.z)}${feedPart}`)
    }
  }

  lines.push('')

  return lines.join('\n')
}

/**
 * Generate cleanup section
 */
function generateCleanup({ cutting, feeds }: ToolpathGenerationParams): string {
  const lines: string[] = []

  lines.push('; Cleanup')
  lines.push(`G0 Z${formatNumber(cutting.zOffset + cutting.safeZHeight)} ; Final retract to safe height above stock top`)
  if (feeds.coolant !== 'off') lines.push('M9 ; Coolant off')
  lines.push('M5.9 ; Stop spindle with safety wrapper')
  lines.push('G27 ; Park: raise Z fully, then move the table to its park position')
  lines.push('; Program ends automatically at end of file')

  return lines.join('\n')
}

/**
 * Generate complete G-code program
 * @param currentTool Tool the program cuts with. There's no default: a wrong T would change tool.
 * @param workplace 1-based WCS (1 = G54 ... 9 = G59.3)
 */
export function generateGCode(
  toolpath: ToolpathPoint[][],
  params: ToolpathGenerationParams,
  currentTool: number,
  workplace: number
): string {
  if (!Number.isInteger(currentTool) || currentTool < 0) {
    throw new Error('A tool must be loaded to generate G-code')
  }
  if (!Number.isInteger(workplace) || workplace < 1 || workplace > 9) {
    throw new Error(`WCS ${workplace} isn't valid`)
  }

  const { cutting, feeds } = params
  const zLevels = calculateZLevels(cutting)
  const sections = [
    generateHeader(params, currentTool),
    generateSetup(currentTool, feeds, workplace, toolpath[0]?.[0])
  ]
  toolpath.forEach((points, i) => {
    sections.push(generateCuttingMoves(points, zLevels[i].depth, i, zLevels[i].isFinishing))
  })
  sections.push(generateCleanup(params))

  return sections.join('\n')
}

/**
 * Validate G-code parameters
 */
export function validateGCodeParameters(params: ToolpathGenerationParams): string[] {
  const errors: string[] = []
  const { stock, cutting, feeds } = params

  // Tool radius validation
  if (cutting.toolRadius <= 0) {
    errors.push('Tool radius must be positive')
  }

  // Stock dimensions validation
  if (stock.shape === 'rectangular') {
    if (!stock.x || stock.x <= 0) {
      errors.push('Stock X dimension must be positive')
    }
    if (!stock.y || stock.y <= 0) {
      errors.push('Stock Y dimension must be positive')
    }
    if (!cutting.clearStockExit && stock.x && cutting.toolRadius >= stock.x / 2) {
      errors.push('Tool radius exceeds half of stock X dimension')
    }
    if (!cutting.clearStockExit && stock.y && cutting.toolRadius >= stock.y / 2) {
      errors.push('Tool radius exceeds half of stock Y dimension')
    }
  } else {
    if (!stock.diameter || stock.diameter <= 0) {
      errors.push('Stock diameter must be positive')
    }
    if (!cutting.clearStockExit && stock.diameter && cutting.toolRadius >= stock.diameter / 2) {
      errors.push('Tool radius exceeds stock radius')
    }
  }

  // Cutting parameters validation
  if (cutting.stepover <= 0 || cutting.stepover > 100) {
    errors.push('Stepover must be between 0 and 100%')
  }

  if (cutting.stepdown <= 0) {
    errors.push('Stepdown must be positive')
  }

  if (cutting.totalDepth <= 0) {
    errors.push('Total depth must be positive')
  }

  if (cutting.safeZHeight <= 0) {
    errors.push('Safe Z height must be positive')
  }

  // Finishing pass validation
  if (cutting.finishingPass) {
    if (cutting.finishingPassHeight <= 0) {
      errors.push('Finishing pass height must be positive')
    }
    if (cutting.finishingPassHeight >= cutting.totalDepth) {
      errors.push('Finishing pass height must be less than total depth')
    }
    if (cutting.finishingPassHeight >= cutting.stepdown) {
      errors.push('Finishing pass height should be less than stepdown value')
    }
  }

  // Feed rate validation
  if (feeds.xy <= 0) {
    errors.push('Horizontal feed rate must be positive')
  }

  if (feeds.z <= 0) {
    errors.push('Vertical feed rate must be positive')
  }

  if (feeds.spindleSpeed <= 0) {
    errors.push('Spindle speed must be positive')
  }

  return errors
}
