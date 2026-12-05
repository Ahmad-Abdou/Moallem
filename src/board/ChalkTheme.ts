import type { ChalkElement, ChalkSymbolDef, ChalkThemeConfig } from '../shared/types';

/**
 * Centralized chalkboard theme configuration.
 * Intentionally invariant across app dark and light modes.
 */
export const DEFAULT_CHALK_THEME: ChalkThemeConfig = {
  boardColor: '#152D22',
  boardColorCenter: '#1E4031',
  frameColor: '#6D4529',
  frameHighlight: '#91603C',
  frameShadow: '#3E2514',
  trayColor: '#56361E',
  chalkPieces: [
    { color: '#F8FAFC', x: 64, width: 34, height: 7 },
    { color: '#FDE047', x: 108, width: 30, height: 7 },
    { color: '#7DD3FC', x: 148, width: 28, height: 7 },
    { color: '#FDA4AF', x: 778, width: 32, height: 7 },
    { color: '#6EE7B7', x: 818, width: 26, height: 7 },
  ],
  palette: {
    white: '#F6F7F2',
    chalk: '#F6F7F2',
    yellow: '#FDE047',
    amber: '#FBBF24',
    sky: '#7DD3FC',
    cyan: '#67E8F9',
    blue: '#60A5FA',
    emerald: '#6EE7B7',
    green: '#86EFAC',
    rose: '#FDA4AF',
    red: '#F87171',
    coral: '#FB7185',
    orange: '#FDBA74',
    purple: '#C4B5FD',
    pink: '#F9A8D4',
    neon: '#E879F9',
    slate: '#CBD5E1',
  },
};

export function mergeChalkTheme(override?: Partial<ChalkThemeConfig>): ChalkThemeConfig {
  if (!override) return DEFAULT_CHALK_THEME;
  return {
    boardColor: override.boardColor ?? DEFAULT_CHALK_THEME.boardColor,
    boardColorCenter: override.boardColorCenter ?? DEFAULT_CHALK_THEME.boardColorCenter,
    frameColor: override.frameColor ?? DEFAULT_CHALK_THEME.frameColor,
    frameHighlight: override.frameHighlight ?? DEFAULT_CHALK_THEME.frameHighlight,
    frameShadow: override.frameShadow ?? DEFAULT_CHALK_THEME.frameShadow,
    trayColor: override.trayColor ?? DEFAULT_CHALK_THEME.trayColor,
    chalkPieces: override.chalkPieces ?? DEFAULT_CHALK_THEME.chalkPieces,
    palette: {
      ...DEFAULT_CHALK_THEME.palette,
      ...(override.palette ?? {}),
    },
  };
}

export function resolveChalkColor(
  color: string | undefined,
  theme: ChalkThemeConfig = DEFAULT_CHALK_THEME,
  fallback = DEFAULT_CHALK_THEME.palette.white,
): string {
  if (!color) return fallback;
  const trimmed = color.trim();
  if (!trimmed) return fallback;
  const lower = trimmed.toLowerCase();
  if (lower === 'none' || lower === 'transparent') return 'none';
  return theme.palette[lower] ?? trimmed;
}

function symEl<T extends ChalkElement>(el: T): T {
  return el;
}

/**
 * Reusable domain shapes ported from DrawCommandEngine onto centered (0, 0) ChalkSymbolDefs.
 */
export const DOMAIN_CHALK_SYMBOLS: Record<string, ChalkSymbolDef> = {
  battery: {
    id: 'battery',
    width: 96,
    height: 64,
    elements: [
      symEl({
        id: 'sym-battery-body',
        type: 'rect',
        start: 0,
        duration: 400,
        x: -38,
        y: -22,
        width: 72,
        height: 44,
        rx: 6,
        stroke: 'amber',
        strokeWidth: 2.6,
        fill: 'amber',
        fillOpacity: 0.14,
      }),
      symEl({
        id: 'sym-battery-nub',
        type: 'rect',
        start: 0,
        duration: 300,
        x: 34,
        y: -9,
        width: 7,
        height: 18,
        rx: 2,
        stroke: 'amber',
        strokeWidth: 2,
        fill: 'amber',
        fillOpacity: 0.55,
      }),
      symEl({
        id: 'sym-battery-plus',
        type: 'text',
        start: 0,
        duration: 250,
        x: 18,
        y: 6,
        text: '+',
        fontSize: 22,
        anchor: 'middle',
        fill: 'yellow',
      }),
      symEl({
        id: 'sym-battery-minus',
        type: 'text',
        start: 0,
        duration: 250,
        x: -20,
        y: 6,
        text: '-',
        fontSize: 22,
        anchor: 'middle',
        fill: 'white',
      }),
    ],
  },
  bulb: {
    id: 'bulb',
    width: 64,
    height: 76,
    elements: [
      symEl({
        id: 'sym-bulb-globe',
        type: 'circle',
        start: 0,
        duration: 450,
        cx: 0,
        cy: -6,
        r: 22,
        stroke: 'yellow',
        strokeWidth: 2.6,
        fill: 'yellow',
        fillOpacity: 0.16,
      }),
      symEl({
        id: 'sym-bulb-filament',
        type: 'path',
        start: 0,
        duration: 350,
        d: 'M -8 6 L -6 -6 L -2 -1 L 2 -7 L 6 -1 L 8 6',
        stroke: 'amber',
        strokeWidth: 2.2,
      }),
      symEl({
        id: 'sym-bulb-base',
        type: 'rect',
        start: 0,
        duration: 300,
        x: -10,
        y: 16,
        width: 20,
        height: 12,
        rx: 3,
        stroke: 'slate',
        strokeWidth: 2.2,
        fill: 'slate',
        fillOpacity: 0.25,
      }),
    ],
  },
  neon: {
    id: 'neon',
    width: 96,
    height: 52,
    elements: [
      symEl({
        id: 'sym-neon-tube',
        type: 'rect',
        start: 0,
        duration: 450,
        x: -42,
        y: -15,
        width: 84,
        height: 30,
        rx: 15,
        stroke: 'neon',
        strokeWidth: 2.8,
        fill: 'neon',
        fillOpacity: 0.18,
      }),
      symEl({
        id: 'sym-neon-arc',
        type: 'path',
        start: 0,
        duration: 350,
        d: 'M -28 0 Q -14 -8 0 0 T 28 0',
        stroke: 'pink',
        strokeWidth: 2.4,
      }),
    ],
  },
  switch: {
    id: 'switch',
    width: 72,
    height: 44,
    elements: [
      symEl({
        id: 'sym-switch-left',
        type: 'circle',
        start: 0,
        duration: 250,
        cx: -24,
        cy: 6,
        r: 5,
        stroke: 'sky',
        strokeWidth: 2.4,
        fill: 'sky',
        fillOpacity: 0.4,
      }),
      symEl({
        id: 'sym-switch-right',
        type: 'circle',
        start: 0,
        duration: 250,
        cx: 24,
        cy: 6,
        r: 5,
        stroke: 'sky',
        strokeWidth: 2.4,
        fill: 'sky',
        fillOpacity: 0.4,
      }),
      symEl({
        id: 'sym-switch-blade',
        type: 'line',
        start: 0,
        duration: 350,
        x1: -20,
        y1: 4,
        x2: 20,
        y2: -12,
        stroke: 'yellow',
        strokeWidth: 3,
      }),
    ],
  },
  resistor: {
    id: 'resistor',
    width: 86,
    height: 40,
    elements: [
      symEl({
        id: 'sym-resistor-zigzag',
        type: 'path',
        start: 0,
        duration: 450,
        d: 'M -40 0 L -26 0 L -20 -12 L -10 12 L 0 -12 L 10 12 L 20 -12 L 26 0 L 40 0',
        stroke: 'orange',
        strokeWidth: 2.8,
      }),
    ],
  },
  capacitor: {
    id: 'capacitor',
    width: 76,
    height: 52,
    elements: [
      symEl({
        id: 'sym-cap-left-lead',
        type: 'line',
        start: 0,
        duration: 250,
        x1: -36,
        y1: 0,
        x2: -8,
        y2: 0,
        stroke: 'sky',
        strokeWidth: 2.6,
      }),
      symEl({
        id: 'sym-cap-right-lead',
        type: 'line',
        start: 0,
        duration: 250,
        x1: 8,
        y1: 0,
        x2: 36,
        y2: 0,
        stroke: 'sky',
        strokeWidth: 2.6,
      }),
      symEl({
        id: 'sym-cap-p1',
        type: 'line',
        start: 0,
        duration: 250,
        x1: -8,
        y1: -20,
        x2: -8,
        y2: 20,
        stroke: 'cyan',
        strokeWidth: 3.4,
      }),
      symEl({
        id: 'sym-cap-p2',
        type: 'line',
        start: 0,
        duration: 250,
        x1: 8,
        y1: -20,
        x2: 8,
        y2: 20,
        stroke: 'cyan',
        strokeWidth: 3.4,
      }),
    ],
  },
  lens: {
    id: 'lens',
    width: 44,
    height: 92,
    elements: [
      symEl({
        id: 'sym-lens-body',
        type: 'path',
        start: 0,
        duration: 450,
        d: 'M 0 -42 Q 20 0 0 42 Q -20 0 0 -42 Z',
        closed: true,
        stroke: 'sky',
        strokeWidth: 2.4,
        fill: 'sky',
        fillOpacity: 0.16,
      }),
      symEl({
        id: 'sym-lens-axis',
        type: 'line',
        start: 0,
        duration: 250,
        x1: 0,
        y1: -38,
        x2: 0,
        y2: 38,
        stroke: 'cyan',
        strokeWidth: 1.4,
        strokeDasharray: '4 4',
      }),
    ],
  },
  gear: {
    id: 'gear',
    width: 72,
    height: 72,
    elements: [
      symEl({
        id: 'sym-gear-ring',
        type: 'circle',
        start: 0,
        duration: 400,
        cx: 0,
        cy: 0,
        r: 22,
        stroke: 'amber',
        strokeWidth: 2.8,
        strokeDasharray: '7 5',
        fill: 'amber',
        fillOpacity: 0.12,
      }),
      symEl({
        id: 'sym-gear-hub',
        type: 'circle',
        start: 0,
        duration: 300,
        cx: 0,
        cy: 0,
        r: 7,
        stroke: 'white',
        strokeWidth: 2.4,
        fill: 'slate',
        fillOpacity: 0.35,
      }),
    ],
  },
  wave: {
    id: 'wave',
    width: 96,
    height: 44,
    elements: [
      symEl({
        id: 'sym-wave-sine',
        type: 'path',
        start: 0,
        duration: 500,
        d: 'M -46 0 Q -34 -20 -23 0 T 0 0 T 23 0 T 46 0',
        stroke: 'cyan',
        strokeWidth: 2.8,
      }),
    ],
  },
  tank: {
    id: 'tank',
    width: 76,
    height: 82,
    elements: [
      symEl({
        id: 'sym-tank-fluid',
        type: 'rect',
        start: 0,
        duration: 350,
        x: -30,
        y: -4,
        width: 60,
        height: 36,
        rx: 4,
        stroke: 'sky',
        strokeWidth: 1.4,
        fill: 'sky',
        fillOpacity: 0.25,
      }),
      symEl({
        id: 'sym-tank-wall',
        type: 'path',
        start: 0,
        duration: 450,
        d: 'M -32 -34 L -32 34 L 32 34 L 32 -34',
        stroke: 'white',
        strokeWidth: 2.8,
      }),
    ],
  },
  piston: {
    id: 'piston',
    width: 68,
    height: 86,
    elements: [
      symEl({
        id: 'sym-piston-chamber',
        type: 'rect',
        start: 0,
        duration: 400,
        x: -26,
        y: -28,
        width: 52,
        height: 62,
        rx: 4,
        stroke: 'slate',
        strokeWidth: 2.4,
        fill: 'sky',
        fillOpacity: 0.08,
      }),
      symEl({
        id: 'sym-piston-head',
        type: 'rect',
        start: 0,
        duration: 350,
        x: -22,
        y: -8,
        width: 44,
        height: 12,
        rx: 2,
        stroke: 'amber',
        strokeWidth: 2.4,
        fill: 'amber',
        fillOpacity: 0.35,
      }),
      symEl({
        id: 'sym-piston-rod',
        type: 'line',
        start: 0,
        duration: 250,
        x1: 0,
        y1: -8,
        x2: 0,
        y2: -38,
        stroke: 'white',
        strokeWidth: 3.2,
      }),
    ],
  },
};

export function getSymbolById(
  symbolId: string,
  sceneSymbols?: ChalkSymbolDef[],
): ChalkSymbolDef | undefined {
  const custom = sceneSymbols?.find((s) => s.id === symbolId);
  if (custom) return custom;
  return DOMAIN_CHALK_SYMBOLS[symbolId];
}

const RTL_CHARS = /[֐-ࣿיִ-﷿ﹰ-﻿]/;

/** True when the text contains Arabic/Hebrew (right-to-left) letters. */
export function isRtlText(text: string | undefined | null): boolean {
  return Boolean(text && RTL_CHARS.test(text));
}

/**
 * SVG text props for right-to-left text: lays out mixed Arabic/English and
 * punctuation in the right order. In RTL, `start`/`end` anchors flip sides, so
 * they are swapped to keep the text exactly where the director placed it.
 */
export function bidiTextProps(
  text: string | undefined | null,
  anchor: 'start' | 'middle' | 'end',
): { textAnchor: 'start' | 'middle' | 'end'; direction?: 'rtl'; unicodeBidi?: 'embed' } {
  if (!isRtlText(text)) return { textAnchor: anchor };
  const swapped = anchor === 'start' ? 'end' : anchor === 'end' ? 'start' : 'middle';
  return { textAnchor: swapped, direction: 'rtl', unicodeBidi: 'embed' };
}
