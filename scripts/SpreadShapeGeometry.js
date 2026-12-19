/* globals
canvas,
foundry,
PIXI
*/
"use strict";

import { Point3d } from "./geometry/3d/Point3d.js";
import { WalledShapeGeometry } from "./WalledShapeGeometry.js";
import { gridUnitsToPixels, pixelsToGridUnits } from "./geometry/util.js";
import { ShapeBuilder } from "./geometry/ShapeBuilder.js";

export class AbstractSpreadShapeGeometry extends WalledShapeGeometry {

  /** @type {boolean} */
  static RECTANGULAR = false;

  /**
   * @param {object|RegionShapeData} shapeData
   * @param {object} opts
   * @param {number} [opts.cornerSpacer=10] Pixel offset away from wall corner to prevent sweep clipping
   * @param {boolean} [opts.isRectangular=false] If true, splits corner spreads into 4 directional quadrants
   */
  constructor(shapeData = {}, opts = {}) {
    opts.cornerSpacer ??= 10;
    opts.isRectangular ??= false;
    super(shapeData, opts);
  }

  /** @override */
  _generateSubGeometries(sweep, cornerTracker) {
    const subGeometries = [];
    for ( const cornerKey of sweep.cornersEncountered ) {
      const spreads = this._generateSpreadsFromCorner(cornerKey, sweep.edgesEncountered, cornerTracker);
      if ( spreads ) subGeometries.push(...spreads);
    }
    return subGeometries;
  }

  _generateSpreadsFromCorner(cornerKey, edgesEncountered, cornerTracker) {
    using corner = PIXI.Point.invertKey(cornerKey);
    const origin2d = this.origin.to2d();

    // If rectangular, ensure corner is inside current bounds
    if ( this.constructor.RECTANGULAR && !this.boundaryShapes[0].getBounds().contains(corner.x, corner.y) ) {
      corner.release();
      return null;
    }

    const dist = PIXI.Point.distanceBetween(origin2d, corner);
    if ( this.distance <= dist ) {
      corner.release();
      return null;
    }

    // Avoid duplicate spreads at the same corner if a closer path already reached it
    const prevCornerDist = cornerTracker.get(cornerKey);
    if ( prevCornerDist && prevCornerDist <= dist ) {
      corner.release();
      return null;
    }
    cornerTracker.set(cornerKey, dist);

    using extendedCorner = extendCornerFromWalls(
      cornerKey,
      edgesEncountered,
      origin2d,
      this.options.cornerSpacer
    );
    const remainingDistance = this.distance - dist;
    const newOrigin = Point3d.tmp.set(extendedCorner.x, extendedCorner.y, this.origin.z);

    if ( this.constructor.RECTANGULAR ) {
      return this.#buildRectangularSpreads(newOrigin, remainingDistance);
    }

    const opts = {
      ...this.options,
      recursionLevel: this.recursionLevel + 1,
      origin: newOrigin,
      distance: remainingDistance
    };

    return [new this.constructor(this.shapeData, opts)];
  }

  #buildRectangularSpreads(newOrigin, remainingDistance) {
    const enclosingFrame = this.boundaryShapes[0].getBounds();
    const origin2d = newOrigin.to2d();
    const spreads = [];

    for ( let i = 0; i < 4; i += 1 ) {
      const dir = Math.normalizeRadians(this.direction + (Math.PI * 0.5 * i));
      const rawShape = this.shapeBuilder(origin2d, remainingDistance, dir);
      const ixBounds = rawShape.getBounds().intersection(enclosingFrame);
      if ( ixBounds.width <= 0 || ixBounds.height <= 0 ) continue;

      const opts = {
        ...this.options,
        recursionLevel: this.recursionLevel + 1,
        origin: newOrigin.clone(),
        direction: dir,
        distance: remainingDistance,
        baseShape: ixBounds,
      };
      spreads.push(new this.constructor(this.shapeData, opts));
    }
    return spreads;
  }
}

/* -------------------------------------------- */
/* Wall Corner Offset Helpers                   */
/* -------------------------------------------- */

function extendCornerFromWalls(cornerKey, edgeSet, origin, cornerSpacer = 10) {
  if ( !edgeSet.size ) return PIXI.Point.invertKey(cornerKey);

  const edges = [...edgeSet].filter(edge => edge.a.key === cornerKey || edge.b.key === cornerKey);
  if ( !edges.length ) return PIXI.Point.invertKey(cornerKey);

  if ( edges.length === 1 ) {
    const edge = edges[0];
    let [cornerPt, otherPt] = edge.a.key === cornerKey ? [edge.a, edge.b] : [edge.b, edge.a];
    cornerPt = PIXI.Point.tmp.set(cornerPt.x, cornerPt.y);
    otherPt = PIXI.Point.tmp.set(otherPt.x, otherPt.y);
    const dist = PIXI.Point.distanceBetween(cornerPt, otherPt);
    const out = otherPt.towardsPoint(cornerPt, dist + cornerSpacer);
    PIXI.Point.release(cornerPt, otherPt);
    return out;
  }

  const orient = foundry.utils.orient2dFast;
  const segments = edges.map(edge => {
    const [cornerPt, otherPt] = edge.a.key === cornerKey ? [edge.a, edge.b] : [edge.b, edge.a];
    return {
      A: PIXI.Point.tmp.copyFrom(cornerPt),
      B: PIXI.Point.tmp.copyFrom(otherPt),
      orient: orient(cornerPt, otherPt, origin)
    };
  });
  segments.sort((a, b) => a.orient - b.orient);

  const ccw = segments[0];
  const cw = segments[segments.length - 1];
  const dir = averageSegments(ccw.A, ccw.B, cw.B);

  const outPoint = PIXI.Point.tmp;
  ccw.A.add(dir.multiplyScalar(cornerSpacer, outPoint).normalize(outPoint), outPoint);

  const oPcw = orient(cw.A, cw.B, outPoint);
  const oTcw = orient(cw.A, cw.B, origin);
  if ( Math.sign(oPcw) !== Math.sign(oTcw) ) {
    ccw.A.add(dir.multiplyScalar(-cornerSpacer, outPoint), outPoint);
  } else {
    const oPccw = orient(ccw.A, ccw.B, outPoint);
    const oTccw = orient(ccw.A, ccw.B, origin);
    if ( Math.sign(oPccw) !== Math.sign(oTccw) ) {
      ccw.A.add(dir.multiplyScalar(-cornerSpacer, outPoint), outPoint);
    }
  }

  segments.forEach(s => { s.A.release(); s.B.release(); });
  dir.release();
  return outPoint;
}

function averageSegments(a, b, c, outPoint) {
  outPoint ??= new PIXI.Point();
  const orient = foundry.utils.orient2dFast(a, b, c);
  if ( !orient ) {
    const norm = b.subtract(a, PIXI.Point.tmp).normalize(PIXI.Point.tmp);
    outPoint.set(-norm.y, norm.x);
    norm.release();
  } else {
    const normB = b.subtract(a, PIXI.Point.tmp).normalize(PIXI.Point.tmp);
    const normC = c.subtract(a, PIXI.Point.tmp).normalize(PIXI.Point.tmp);
    normB.add(normC, outPoint).multiplyScalar(0.5, outPoint);
    PIXI.Point.release(normB, normC);
  }
  return outPoint;
}

export class SpreadConeGeometry extends AbstractSpreadShapeGeometry {

  /** @type {boolean} */
  static RECTANGULAR = false;

  /**
   * @param {object|ConeShapeData} shapeData
   * @param {object} opts
   */
  constructor(shapeData = {}, opts = {}) {
    opts.direction ??= shapeData.rotationRad ?? Math.toRadians(shapeData.rotation ?? 0);
    opts.distance ??= shapeData.radius ?? gridUnitsToPixels(shapeData.radiusGridded ?? 0);
    super(shapeData, opts);
  }

  shapeBuilder(origin, distance, direction) {
    return ShapeBuilder.fromConeShape({
      ...this.shapeData,

      x: origin.x,
      y: origin.y,
      radius: distance,
      rotationRad: direction,

      // Quicker to remove than to recalculate.
      radiusGridded: null,
      rotation: null,
    })[0];
  }

  static fromShape(shapeData, opts = {}) {
    // Add in grid units and radians.
    shapeData = { ...shapeData };
    shapeData.radiusGridded = pixelsToGridUnits(shapeData.radius);
    shapeData.angleRad = Math.toRadians(shapeData.angle);
    shapeData.rotationRad = Math.toRadians(shapeData.rotation);
    return new this(shapeData, opts);
  }
}

export class SpreadCircleGeometry extends AbstractSpreadShapeGeometry {

  /** @type {boolean} */
  static RECTANGULAR = false;

  /**
   * @param {object|CircleShapeData} shapeData
   * @param {object} opts
   */
  constructor(shapeData = {}, opts = {}) {
    opts.distance ??= shapeData.radius ?? gridUnitsToPixels(shapeData.radiusGridded ?? 0);
    super(shapeData, opts);
  }

  shapeBuilder(origin, distance) {
    return ShapeBuilder.fromCircleShape({
      ...this.shapeData,

      x: origin.x,
      y: origin.y,
      radius: distance,

      // Quicker to remove than to recalculate.
      radiusGridded: null,
    })[0];
  }

  static fromShape(shapeData, opts = {}) {
    // Add in grid units and radians.
    shapeData = { ...shapeData };
    shapeData.radiusGridded = pixelsToGridUnits(shapeData.radius);
    return new this(shapeData, opts);
  }
}

export class SpreadEllipseGeometry extends AbstractSpreadShapeGeometry {

  /** @type {boolean} */
  static RECTANGULAR = true;

  /**
   * @param {object|EllipseShapeData} shapeData
   * @param {object} opts
   */
  constructor(shapeData = {}, opts = {}) {
    opts.direction ??= shapeData.rotationRad ?? Math.toRadians(shapeData.rotation ?? 0);
    if ( !opts.distance ) {
      const radiusX = shapeData.radiusX ?? gridUnitsToPixels(shapeData.radiusXGridded ?? 0);
      const radiusY = shapeData.radiusY ?? gridUnitsToPixels(shapeData.radiusYGridded ?? 0);
      opts.distance = Math.max(radiusX, radiusY);
    }
    super(shapeData, opts);
  }

  shapeBuilder(origin, distance, direction) {
    // The x and y radii should change proportionately to the distance.
    const ratio = distance / this.options.rootDistance;
    const shapeData = this.shapeData;
    const oldRadiusX = shapeData.radiusX ?? gridUnitsToPixels(shapeData.radiusXGridded ?? 0);
    const oldRadiusY = shapeData.radiusY ?? gridUnitsToPixels(shapeData.radiusYGridded ?? 0);
    const radiusX = oldRadiusX * ratio;
    const radiusY = oldRadiusY * ratio;

    return ShapeBuilder.fromEllipseShape({
      ...shapeData,

      x: origin.x,
      y: origin.y,
      radiusX,
      radiusY,
      rotationRad: direction,

      // Quicker to remove than to recalculate.
      radiusGridded: null,
      rotation: null,
    })[0];
  }

  static fromShape(shapeData, opts = {}) {
    // Add in grid units and radians.
    shapeData = { ...shapeData };
    shapeData.radiusXGridded = pixelsToGridUnits(shapeData.radiusX);
    shapeData.radiusYGridded = pixelsToGridUnits(shapeData.radiusY);
    shapeData.rotationRad = Math.toRadians(shapeData.rotation);
    return new this(shapeData, opts);
  }
}

export class SpreadRectangleGeometry extends AbstractSpreadShapeGeometry {

  /** @type {boolean} */
  static RECTANGULAR = true;

  /**
   * @param {object|RectangleShapeData} shapeData
   * @param {object} opts
   */
  constructor(shapeData = {}, opts = {}) {
    opts.direction ??= shapeData.rotationRad ?? Math.toRadians(shapeData.rotation ?? 0);
    if ( !opts.distance ) {
      const width = shapeData.width ?? gridUnitsToPixels(shapeData.widthGridded ?? 0);
      const height = shapeData.height ?? gridUnitsToPixels(shapeData.heightGridded ?? 0);
      opts.distance = Math.max(width, height);
    }
    super(shapeData, opts);
  }

  shapeBuilder(origin, distance, direction) {
    // The width/length should change proportionately to the distance.
    const ratio = distance / this.options.rootDistance;
    const shapeData = this.shapeData;
    const oldHeight = shapeData.height ?? gridUnitsToPixels(shapeData.heightGridded ?? 0);
    const oldWidth = shapeData.width ?? gridUnitsToPixels(shapeData.widthGridded ?? 0);
    const height = oldHeight * ratio;
    const width = oldWidth * ratio;

    return ShapeBuilder.fromRectangleShape({
      ...this.shapeData,

      x: origin.x,
      y: origin.y,
      height,
      width,
      rotationRad: direction,

      // Quicker to remove than to recalculate.
      heightGridded: null,
      widthGridded: null,
      rotation: null,
    })[0];
  }

  static fromShape(shapeData, opts = {}) {
    // Add in grid units and radians.
    shapeData = { ...shapeData };
    shapeData.heightGridded = pixelsToGridUnits(shapeData.height);
    shapeData.widthGridded = pixelsToGridUnits(shapeData.width);
    shapeData.rotationRad = Math.toRadians(shapeData.rotation);
    return new this(shapeData, opts);
  }
}

