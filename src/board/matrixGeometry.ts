/**
 * Size and cell positions of a whiteboard `matrix` (a rows × cols grid in
 * square brackets, optionally named: "A = [ … ]").
 *
 * One place for the geometry, so the renderer, the label layout, the board
 * facts given to the tutor and the board check all agree on where it is.
 */
import type { BoardDrawCommand } from '../shared/types';

export type MatrixCmd = Extract<BoardDrawCommand, { op: 'matrix' }>;

export const MATRIX_BRACKET_PAD = 10;

export interface MatrixGeometry {
  nRows: number;
  nCols: number;
  cellW: number;
  cellH: number;
  /** Width of the "A =" name in front of the brackets (0 without a name). */
  nameW: number;
  /** Left edge of the left bracket. */
  bracketX: number;
  /** Top-left of cell (0, 0). */
  gridX: number;
  gridY: number;
  /** Right edge of the right bracket. */
  bracketRight: number;
  /** Width of the operator after the brackets ("×", "=") with its gaps. */
  afterW: number;
  /** Whole element, name and operator included. */
  w: number;
  h: number;
}

export function matrixNameText(cmd: MatrixCmd): string {
  return cmd.name ? `${cmd.name} =` : '';
}

export function matrixGeometry(cmd: MatrixCmd): MatrixGeometry {
  const nRows = Math.max(1, cmd.rows.length);
  const nCols = Math.max(1, ...cmd.rows.map((r) => r.length));
  const longest = Math.max(1, ...cmd.rows.flat().map((v) => String(v).length));
  const cellW = cmd.cellW ?? Math.max(46, longest * 10 + 20);
  const cellH = cmd.cellH ?? 38;
  // Georgia 600 18px: ~11 px a character; the "=" and gap after it.
  const nameText = matrixNameText(cmd);
  const nameW = nameText ? nameText.length * 11 + 12 : 0;
  const bracketX = cmd.x + nameW;
  const gridX = bracketX + MATRIX_BRACKET_PAD;
  const bracketRight = gridX + nCols * cellW + MATRIX_BRACKET_PAD;
  const afterW = cmd.after ? cmd.after.length * 14 + 30 : 0;
  return {
    nRows,
    nCols,
    cellW,
    cellH,
    nameW,
    bracketX,
    gridX,
    gridY: cmd.y,
    bracketRight,
    afterW,
    w: nameW + 2 * MATRIX_BRACKET_PAD + nCols * cellW + afterW,
    h: nRows * cellH,
  };
}
