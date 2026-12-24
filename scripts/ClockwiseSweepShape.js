/* globals
foundry,
PIXI,
*/
"use strict";

/* Testing
Draw = CONFIG.GeometryLib.Draw;
draw = new Draw();

MAX_TEXTURE_SIZE = Math.pow(2, 16);
INV_MAX_TEXTURE_SIZE = 1 / MAX_TEXTURE_SIZE;
function pointFromKey(key) {
  const x = ~~(key * INV_MAX_TEXTURE_SIZE);
  const y = key % MAX_TEXTURE_SIZE;
  return {x, y}
}


[t] = canvas.templates.placeables
t.shape._sweep.edgesEncountered.forEach(edge => draw.segment(edge))
t.shape._sweep.cornersEncountered.forEach(corner => draw.point(pointFromKey(corner), { radius: 2 }))

*/

const tmpPt = new PIXI.Point();

/**
 * Extend Clockwise Sweep to track when the sweep hits wall corners or wall edges.
 * Used for bounce and spread options for templates.
 * Also handles other shape-specific modifications to sweep previously done using libWrapper.
 */
export class ClockwiseSweepShape extends foundry.canvas.geometry.ClockwiseSweepPolygon {
  /**
   * "Corner" points encountered. Corners are when the sweep hits a non-limited wall
   * and must extend the sweep beyond that point.
   * @type {Point[]}
   */
  cornersEncountered = new Set();

  /**
   * "Edges" or walls encountered. Added if the wall forms part of the polygon.
   * @type {Set<Wall>}
   */
  edgesEncountered = new Set();

  /** @inheritdoc */
  _compute() {
    // Cannot define tmpPt on module load b/c PIXI.Point.tmp not yet defined.
    //tmpPt ??= PIXI.Point.tmp;
    this.cornersEncountered.clear();
    this.edgesEncountered.clear();
    super._compute();
  }

  addPoint(point) {
    super.addPoint(point);
    if ( !Object.hasOwn(point, "cwEdges") ) return; // If calling simply "addPoint", ignore the rest.

    // Super will skip repeated points, which really should not happen in sweep.
    // const l = this.points.length;
    // if ( (x === this.points[l-2]) && (y === this.points[l-1]) ) return this;
    if ( point.isEndpoint ) this.cornersEncountered.add(tmpPt.copyFrom(point).key); // Floored integer (pixel)
    point.cwEdges.forEach(edge => this.edgesEncountered.add(edge));
  }
}
