/* globals
canvas,
foundry,
PIXI
*/
"use strict";

import { Point3d } from "./geometry/3d/Point3d.js";
import { ClipperPaths } from "./geometry/ClipperPaths.js";
import { ClockwiseSweepShape } from "./ClockwiseSweepShape.js";
import { LightWallSweep } from "./ClockwiseSweepLightWall.js";
import { pixelsToGridUnits } from "./geometry/util.js";
import { ConePrimitive } from "./geometry/placeable_geometry/ConeGeometricPrimitive.js";
import { CenteredRectangle } from "./geometry/CenteredPolygon/CenteredRectangle.js";
import { Ellipse } from "./geometry/Ellipse.js";

const origin2d = new PIXI.Point(0, 0);
Object.freeze(origin2d);

export class WalledShapeGeometry {

  static DEFAULT_MAX_RECURSIONS = 10;

  /** @type {Point3d} */
  origin = new Point3d(0, 0, 0);

  /** @type {PIXI.Polygon|PIXI.Circle|PIXI.Rectangle} */
  baseShape;

  /** @type {number} Pixel units */
  distance = 0;

  /** @type {number} Radians */
  direction = 0;

  /** @type {object} */
  options = {};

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
   * @param {number} [opts.level=0]                   Current recursion depth
   * @param {number|null} [opts.elevation=null]       Elevation for Wall Height / v14 vertical filtering
   */
  constructor(baseShape, opts = {}) {
    this.baseShape = baseShape;
    this.origin.copyFrom(opts.origin ?? { x: baseShape.x ?? 0, y: baseShape.y ?? 0, z: 0 });
    this.origin.roundDecimals();

    this.distance = opts.distance ?? 0;
    this.direction = opts.direction ?? 0;

    this.options = {
      wallRestriction: "move",
      maxRecursions: this.DEFAULT_MAX_RECURSIONS,
      level: 0,
      elevation: null,
      gridded: false,
      density: 0,
      ...opts
    };
  }

  /** @type {boolean} */
  get doRecursion() {
    return this.options.level < this.options.maxRecursions;
  }

  /** @type {Array<PIXI.Polygon|PIXI.Circle|PIXI.Rectangle>} */
  get boundaryShapes() {
    return [this.baseShape];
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

    const paths = ClipperPaths.fromPolygons(polys);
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
    const cfg = {
      type: this.options.wallRestriction,
      source: this,
      boundaryShapes: this.boundaryShapes,
      lightWall: this.options.lastReflectedEdge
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

  // ----- Basic shapes, at origin ----- //

  /**
   * Ray shape, based on foundry.canvas.placeables.MeasuredTemplate.getRayShape.
   * @param {number} distance       Length of the ray, in pixel units
   * @param {number} direction      Direction of the ray, in radians
   * @param {number} width          Width of the ray, in pixel units
   * @param {boolean} [gridded=false]       If true, use the gridded form
   * @returns {PIXI.Polygon} Polygon shape, originating at 0,0.
   */
  static getRayShape(distance, direction, width, gridded = false) {
    const tmpPts = PIXI.Point.createN(4);
    const [p00, p01, p10, p11] = tmpPts;

    origin2d.fromAngle(direction - Math.PI_1_2, distance, p00); // Minus 90º.
    origin2d.fromAngle(direction + Math.PI_1_2, distance, p01); // Plus 90º.

    // Grid ray.
    if ( gridded ) {
      const dir = Math.toDegrees(direction);
      const dist = pixelsToGridUnits(distance);
      p10.copyFrom(canvas.grid.getTranslatedPoint(p00, dir, dist));
      p11.copyFrom(canvas.grid.getTranslatedPoint(p01, dir, dist));

    // Euclidean ray.
    } else {
      p00.fromAngle(direction, distance, p10);
      p01.fromAngle(direction, distance, p11);
    }

    const out = new PIXI.Polygon(p00, p10, p11, p01);
    tmpPts.forEach(pt => pt.release());
    return out;
  }

  /**
   * Circle shape, based on foundry.canvas.placeables.MeasuredTemplate.getCircleShape.
   * @param {number} distance       Length of the ray, in pixel units
   * @param {boolean} [gridded=false]       If true, use the gridded form
   * @returns {PIXI.Circle|PIXI.Polygon} Circle shape, originating at 0,0.
   */
  static getCircleShape(distance, gridded = false) {
    // Grid circle.
    if ( gridded ) return new PIXI.Polygon(canvas.grid.getCircle(origin2d, pixelsToGridUnits(distance)));

    // Euclidean circle.
    else return new PIXI.Circle(0, 0, distance);
  }

  /**
   * Ellipse shape.
   * @param {number} distance       Length of the ray, in pixel units
   * @param {boolean} [gridded=false]       If true, use the gridded form
   * @returns {Ellipse|PIXI.Polygon} Circle shape, originating at 0,0.
   */
  static getEllipseShape(radiusX, radiusY, rotation, gridded = false) {
    // Grid ellipse.
    if ( gridded ) {
      const distX = pixelsToGridUnits(radiusX);
      const distY = pixelsToGridUnits(radiusY);
      const rot = Math.toDegrees(rotation);
      return new PIXI.Polygon(canvas.grid.getEllipse(origin2d, distX, distY, rot));
    }

    // Euclidean ellipse.
    else {
      const out = new Ellipse(0, 0, radiusX, radiusY);
      out.radians = rotation;
      return out;
    }
  }

  /**
   * Cone shape.
   * @param {number} distance       Length of the cone, in pixel units
   * @param {number} direction      Direction of the cone, in radians
   * @param {number} angle          Angle of the cone, in radians
   * @param {boolean} [gridded=false]       If true, use the gridded form
   * @param {"round"|"flat"|"semicircle"} [curvature="round"]      Type of cone top
   * @returns {PIXI.Polygon} Polygon shape, originating at 0,0.
   */
  static getConeShape(distance, direction, angle, density, gridded = false, curvature = "round") {
    if ( (distance <= 0) || (angle <= 0) ) return new PIXI.Polygon();

    if ( gridded ) {
      const dist = pixelsToGridUnits(distance);
      const dir = Math.toDegrees(direction);
      const theta = Math.toDegrees(angle);
      return new PIXI.Polygon(canvas.grid.getCone(origin2d), dist, dir, theta);
    }

    return ConePrimitive.construct2dConeShape(origin2d, distance, angle, direction, curvature, density);
  }

  /**
   * Rectangle shape.
   * @param {number} distance       Length of the rectangle, in pixel units
   * @param {number} direction      Direction of the rectangle, in radians
   * @param {boolean} [gridded=false]       If true, use the gridded form
   * @returns {PIXI.Rectangle} Originating at 0,0.
   */
  static getRectShape(distance, direction, gridded = false) {
    using endpoint = PIXI.Point.tmp;
    if ( gridded ) {
      const dist = pixelsToGridUnits(distance);
      const dir = Math.toDegrees(direction);
      endpoint.copyFrom(canvas.grid.getTranslatedPoint(origin2d, direction, distance));
    } else origin2d.fromAngle(direction, distance, endpoint);
    return new PIXI.Rectangle(0, 0, endpoint.x, endpoint.y).normalize();
  }

  /**
   * Line shape.
   * @param {number} distance
   * @param {number} direction
   * @param {number} width
   * @param {boolean} [gridded=false]       If true, use the gridded form
   * @returns {PIXI.Polygon} Line anchor will be at 0,0.
   */
  static getLineShape(distance, direction, width, gridded = false) {
    if ( gridded ) {
      const length = pixelsToGridUnits(distance);
      const dir = Math.toDegrees(direction);
      const w = pixelsToGridUnits(width);
      return new PIXI.Polygon(canvas.grid.getLine(origin2d, length, w, dir));
    }

    // Build the rectangular line in a given direction.
    const centeredRect = CenteredRectangle.fromDimensions(origin2d, distance, width);
    centeredRect.radians = direction;

    // From the polygon, get the anchor location, which is the middle of the last edge.
    using anchorPlatonic = PIXI.Point.tmp.set(-width * 0.5, 0);
    using anchor = centeredRect.toCartesianCoords(anchorPlatonic);
    return centeredRect.translate(-anchor.x, -anchor.y); // Move anchor to 0,0.
  }

}
