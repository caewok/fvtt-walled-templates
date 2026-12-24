/* globals
canvas,
ClipperLib,
CONST,
foundry,
PIXI
*/
"use strict";

import { Point3d } from "./geometry/3d/Point3d.js";
import { ClipperPaths } from "./geometry/ClipperPaths.js";
import { ClockwiseSweepShape } from "./ClockwiseSweepShape.js";
import { LightWallSweep } from "./ClockwiseSweepLightWall.js";
import { pixelsToGridUnits } from "./geometry/util.js";
import { CenteredRectangle } from "./geometry/CenteredPolygon/CenteredRectangle.js";
import { Ellipse } from "./geometry/Ellipse.js";
import { ShapeBuilder } from "./geometry/ShapeBuilder.js";

const origin2d = new PIXI.Point(0, 0);
Object.freeze(origin2d);

export class WalledShapeGeometry {

  static DEFAULT_MAX_RECURSIONS = 10;

  /** @type {Point3d} */
  origin = new Point3d(0, 0, 0);

  /** @type {(PIXI.Polygon|PIXI.Circle|PIXI.Rectangle)[]} */
  boundaryShapes = [];

  /** @type {number<pixels>} */
  distance = 0;

  /** @type {number<radians>} */
  direction = 0;

  /** @type {object} */
  options = {};

  /** @type {object|RegionShapeData} */
  shapeData = {};

  /** @type {ClockwiseSweepShape|LightWallSweep} */
  sweepClass = ClockwiseSweepShape;

  /**
   * @param {PIXI.Polygon|PIXI.Circle|PIXI.Rectangle} baseShape  The shape in canvas coordinates
   *                                                             (already translated to origin)
   * @param {object} [opts]
   * @param {Point3d|object} [opts.origin]            Origin point in 3D canvas coordinates
   * @param {number} [opts.distance=0]                Max radius/length in pixels
   * @param {number} [opts.direction=0]               Direction in radians
   * @param {string} [opts.wallRestriction="move"]    Wall restriction type ("move", "sight", "sound", "light")
   * @param {number} [opts.maxRecursions=0]           Maximum bounce/spread depth
   * @param {number} [opts.recursionLevel=0]                   Current recursion depth
   * @param {number|null} [opts.elevation=null]       Elevation for Wall Height / v14 vertical filtering
   * @param {(PIXI.Polygon|PIXI.Ellipse|PIXI.Circle)[]} [opts.extraBoundaryShapes]
   */
  constructor(shapeData = {}, opts = {}) {
    this.origin.copyFrom(opts.origin ?? { x: shapeData.x ?? 0, y: shapeData.y ?? 0, z: 0 });
    this.distance = opts.distance;
    this.direction = opts.direction;
    this.#recursionLevel = opts.recursionLevel || 0;
    this.shapeData = { ...shapeData };
    this.options = {
      wallRestriction: "move",
      maxRecursions: this.constructor.DEFAULT_MAX_RECURSIONS,
      elevation: null,
      ...opts
    };
    this.options.rootDistance ??= this.distance;

    // In most cases, probably better to create a new base shape that corresponds to the
    // smaller size for this recursive level.
    const baseShape = opts.baseShape ?? this.shapeBuilder(this.origin, this.distance, this.direction);
    this.options.rootBoundary ??= baseShape;
    this.boundaryShapes.push(baseShape, ...(opts.extraBoundaryShapes ?? []));
    delete this.options.baseShape;
    delete this.options.extraBoundaryShapes;
  }

  /** @type {number} */
  #recursionLevel = 0;

  get recursionLevel() { return this.#recursionLevel; }


  /**
   * Function that builds the shape at a given location, distance and direction for
   * use in the recursion.
   * @returns {PIXI.Polygon}
   */
  shapeBuilder(origin, distance, direction) {
    throw Error("Must be defined by subclass.");
  }

  /** @type {boolean} */
  get doRecursion() {
    return this.#recursionLevel < this.options.maxRecursions;
  }

  /**
   * Compute the final unioned polygon(s) restricted by walls and expanded by spread/reflection.
   * Returned polygons are in canvas coordinates (ready for Region geometry).
   * @param {boolean} [recurse=true]
   * @returns {PIXI.Polygon[]}
   */
  computePolygons(recurse = true) {
    const sweep = this.computeSweep();
    if ( !recurse || !this.doRecursion ) return [sweep];

    const { polys } = this._recurse(sweep, new Map());
    polys.push(sweep);

    const valid = polys.filter(p => p.points.length >= 6 && p.points.every(Number.isFinite));
    const paths = ClipperPaths.fromPolygons(valid);
    const combined = paths.combine();
    combined.clean();
    const resultPolys = combined.toPolygons();
    return resultPolys.length ? resultPolys : [sweep];
  }

  /**
   * Run a clockwise sweep bounded by the current shape.
   * @returns {ClockwiseSweepShape|LightWallSweep}
   */
  computeSweep() {
    // For wide beams, the far corners are at hypot(length, width / 2).
    // That is inside 2 * distance unless the beam is very wide.
    // Also ensures flat cones are included.
    const radius = this.shapeData.width
      ? (Math.hypot(this.distance, this.shapeData.width / 2) * 1.1) : (this.distance * 2);

    const cfg = {
      type: this.options.wallRestriction,
      source: this,
      boundaryShapes: [...this.boundaryShapes],
      lightWall: this.options.lastReflectedEdge,
      radius,
    };

    // Vertical bounds support
    let wallHasBottomBelow = Number.POSITIVE_INFINITY;
    let wallHasTopAbove = Number.NEGATIVE_INFINITY;
    if ( this.options.elevation !== null && this.options.elevation !== undefined ) {
      wallHasBottomBelow = this.options.elevation;
      wallHasTopAbove = this.options.elevation;
    }
    cfg.source.object ??= {};
    cfg.source.object.b ??= wallHasBottomBelow;
    cfg.source.object.t ??= wallHasTopAbove;
    this.origin.b = wallHasBottomBelow;
    this.origin.t = wallHasTopAbove;

    let SweepCls = this.sweepClass;
    if ( SweepCls === LightWallSweep && !this.options.lastReflectedEdge ) {
      SweepCls = ClockwiseSweepShape;
    }

    const sweep = new SweepCls();
    sweep.initialize(this.origin, cfg);
    sweep.compute();
    return sweep;
  }

  /**
   * Compute the final shape as a Clipper polygon tree: outer contours, holes and nested islands.
   * @param {boolean} [recurse=true]
   * @returns {ClipperLib.PolyTree}
   */
  computeClipperPolyTree(recurse = true) {
    const sweep = this.computeSweep();
    const polys = [sweep];
    if ( recurse && this.doRecursion ) polys.push(...this._recurse(sweep, new Map()).polys);
    const tree = unionToPolyTree(polys);

    // Fall back to the unreflected shape if the union came back empty.
    return tree.ChildCount() ? tree : unionToPolyTree([sweep], 0);
  }

  /**
   * Recursively generate and sweep child shapes.
   * @param {ClockwiseSweepPolygon} sweep
   * @param {Map} recursionTracker
   * @returns {{ polys: PIXI.Polygon[], recurseData: WalledShapeGeometry[] }}
   */
  _recurse(sweep, recursionTracker) {
    const polys = [];
    const recurseData = [];
    const subGeometries = this._generateSubGeometries(sweep, recursionTracker);

    for ( const subGeom of subGeometries ) {
      if ( !subGeom ) continue;
      const subsweep = subGeom.computeSweep();
      polys.push(subsweep);
      recurseData.push(subGeom);

      if ( subGeom.doRecursion ) {
        const { polys: childPolys, recurseData: childData } = subGeom._recurse(subsweep, recursionTracker);
        polys.push(...childPolys);
        if ( childData.length ) recurseData.push(...childData);
      }
    }

    return { polys, recurseData };
  }

  /**
   * Implemented by SpreadShapeGeometry and ReflectShapeGeometry.
   * @param {ClockwiseSweepPolygon} _sweep
   * @param {Map} _recursionTracker
   * @returns {WalledShapeGeometry[]}
   */
  _generateSubGeometries(_sweep, _recursionTracker) {
    return [];
  }
}

const MIN_HOLE_AREA = 4; // Units: px². Holes smaller than this are treated as seams between sweeps.

/**
 * Union Clipper paths into a polygon tree. Path orientation is used as given.
 * @param {ClipperPoint[][]} paths
 * @param {number} [minHoleArea]
 * @returns {ClipperLib.PolyTree}
 */
function unionPathsToPolyTree(paths, minHoleArea = MIN_HOLE_AREA) {
  const scalingFactor = CONST.CLIPPER_SCALING_FACTOR;
  const { Clipper, ClipType, PolyType, PolyFillType, PolyTree } = ClipperLib;

  const union = ps => {
    const tree = new PolyTree();
    const clipper = new Clipper();
    clipper.StrictlySimple = true;
    clipper.AddPaths(ps, PolyType.ptSubject, true);
    clipper.Execute(ClipType.ctUnion, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
    return tree;
  };

  const tree = union(paths);
  if ( !minHoleArea ) return tree;

  // Drop sliver holes left where adjacent shapes meet.
  const minArea = minHoleArea * (scalingFactor ** 2);
  const contours = Clipper.PolyTreeToPaths(tree);
  const kept = contours.filter(c => Clipper.Area(c) >= 0 || Math.abs(Clipper.Area(c)) >= minArea);
  return kept.length === contours.length ? tree : union(kept);
}

/** Union raw sweep polygons. All are outer contours, so force positive orientation. */
function unionToPolyTree(polys, minHoleArea = MIN_HOLE_AREA) {
  const scalingFactor = CONST.CLIPPER_SCALING_FACTOR;
  const paths = [];
  for ( const poly of polys ) {
    if ( poly.points.length < 6 || !poly.points.every(Number.isFinite) ) continue;
    const path = poly.toClipperPoints({ scalingFactor });
    if ( !ClipperLib.Clipper.Orientation(path) ) path.reverse();
    paths.push(path);
  }
  return unionPathsToPolyTree(paths, minHoleArea);
}

/**
 * Union the results of one or more `_createClipperPolyTree` calls, keeping holes and islands.
 * @param {(ClipperLib.PolyTree|ClipperPoint[]|Point[]|number[]|null)[]} results
 * @returns {ClipperLib.PolyTree}
 */
export function unionPolyTrees(results, minHoleArea = MIN_HOLE_AREA) {
  const { Clipper, PolyTree } = ClipperLib;
  const scale = CONST.CLIPPER_SCALING_FACTOR;
  const paths = [];

  for ( const result of results ) {
    if ( !result ) continue;

    // Trees: take every contour as is. Holes already have the opposite winding.
    if ( result instanceof PolyTree ) {
      paths.push(...Clipper.PolyTreeToPaths(result));
      continue;
    }

    // Arrays are a single outer path, as in Foundry's own handling.
    let path;
    if ( typeof result[0] === "number" ) {
      path = [];
      for ( let i = 0; i < result.length; i += 2 ) {
        path.push({ X: Math.round(result[i] * scale), Y: Math.round(result[i + 1] * scale) });
      }
    } else if ( "X" in (result[0] ?? {}) ) {
      path = [...result];
    } else {
      path = result.map(p => ({ X: Math.round(p.x * scale), Y: Math.round(p.y * scale) }));
    }
    if ( path.length < 3 ) continue;
    if ( !Clipper.Orientation(path) ) path.reverse();
    paths.push(path);
  }

  return unionPathsToPolyTree(paths, minHoleArea);
}


