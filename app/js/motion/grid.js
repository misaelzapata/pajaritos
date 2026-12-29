// The motion grid: the camera picture reduced to 64x48 cells, read every watch tick (frame-reader.js).
export const GRID_COLUMNS = 64;
export const GRID_ROWS = 48;
// A cell's brightness must move this many levels (of 255) to count as a change: the grid's own noise and the flicker
// of a still yard stay under it, a bird covering most of a cell goes past it.
export const CELL_CHANGE_LEVELS = 22;
