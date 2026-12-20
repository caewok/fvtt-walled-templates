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
import { cross2d } from "./util.js";

export class AbstractSpreadShapeGeometry extends WalledShapeGeometry {

  /** @type {boolean} */
  static RECTANGULAR = false;

  /** @type {number} */
  static GRAZE_EPS = 0.5; // Units: px. Wall endpoints closer than this to the grazing line are treated as collinear.

  /** @type {boolean} If true, spreads are clipped to the original shape. */
  static CLIP_TO_ROOT = false;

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

    // The corner must be inside the real shape, not just its bounding box.
    if ( !this.boundaryShapes[0].contains(corner.x, corner.y) ) return null;

    const dist = PIXI.Point.distanceBetween(origin2d, corner);
    if ( this.distance <= dist ) return null;

    // Avoid duplicate spreads at the same corner if a closer path already reached it
    const prevCornerDist = cornerTracker.get(cornerKey);
    if ( prevCornerDist && prevCornerDist <= dist ) return null;
    cornerTracker.set(cornerKey, dist);

    using spreadPt = spreadOriginForCorner(
      cornerKey,
      edgesEncountered,
      origin2d,
      { cornerSpacer: this.options.cornerSpacer, grazeEPS: this.constructor.GRAZE_EPS },
    );
    if ( !spreadPt ) return null; // Head-on corner.

    // Path length runs through the new origin, so measure to it.
    const remainingDistance = this.distance - PIXI.Point.distanceBetween(origin2d, spreadPt);
    if ( remainingDistance.almostLessThan(0) ) return null;

    const newOrigin = Point3d.tmp.set(spreadPt.x, spreadPt.y, this.origin.z);
    if ( this.constructor.RECTANGULAR ) return this.#buildRectangularSpreads(newOrigin, remainingDistance);

    return [new this.constructor(this.shapeData, {
      ...this.options,
      recursionLevel: this.recursionLevel + 1,
      origin: newOrigin,
      distance: remainingDistance,
      extraBoundaryShapes: this.#rootClip(),
    })];
  }

  #rootClip() {
    return this.constructor.CLIP_TO_ROOT ? [this.options.rootBoundary] : [];
  }


  #buildRectangularSpreads(newOrigin, remainingDistance) {
    const frameBounds = this.options.rootBoundary.getBounds();
    using origin2d = newOrigin.to2d();
    const spreads = [];

    for ( let i = 0; i < 4; i += 1 ) {
      const dir = Math.normalizeRadians(this.direction + (Math.PI * 0.5 * i));
      const rawShape = this.shapeBuilder(origin2d, remainingDistance, dir);

      // Bounds are only a cheap overlap test.
      const ixBounds = rawShape.getBounds().intersection(frameBounds);
      if ( ixBounds.width <= 0 || ixBounds.height <= 0 ) continue;

      spreads.push(new this.constructor(this.shapeData, {
        ...this.options,
        recursionLevel: this.recursionLevel + 1,
        origin: newOrigin.clone(),
        direction: dir,
        distance: remainingDistance,
        baseShape: rawShape,
        extraBoundaryShapes: this.#rootClip(), // Keep the spread inside the parent's shape.
      }));
    }
    return spreads;
  }
}

/* -------------------------------------------- */
/* Wall Corner Offset Helpers                   */
/* -------------------------------------------- */

/**
 * Where to start the child shape for a spread around a corner.
 * Continues the origin→corner ray by `cornerSpacer`, so the child sees everything in the shadow.
 * @returns {PIXI.Point|null} Null if the corner is hit head-on (walls on both sides of the ray).
 */
function spreadOriginForCorner(cornerKey, edgeSet, origin, { cornerSpacer = 10, grazeEPS = 0.5 }) {
  using corner = PIXI.Point.invertKey(cornerKey);
  using delta = corner.subtract(origin);
  delta.normalize(delta);
  if ( Number.isNaN(delta.x) || Number.isNaN(delta.y) ) return null;

  // On which side of the grazing ray does each wall at this corner lie?
  // "Cross" is the perpendicular distance in px, because u is a unit vector.
  let side1 = false;
  let side2 = false;
  using cornerDelta = PIXI.Point.tmp;
  for ( const edge of edgeSet ) {
    let other;
    if ( edge.a.key === cornerKey ) other = edge.b;
    else if ( edge.b.key === cornerKey ) other = edge.a;
    else continue;

    other.subtract(corner, cornerDelta);
    const cross = cross2d(delta, cornerDelta);
    if ( cross > grazeEPS ) side1 = true;
    else if (cross < -grazeEPS ) side2 = true;
  }
  if ( !(side1 ^ side2) ) return null;

  const out = PIXI.Point.tmp;
  return delta.multiplyScalar(cornerSpacer, out).add(corner, out);
}


export class SpreadConeGeometry extends AbstractSpreadShapeGeometry {

  /** @type {boolean} */
  static RECTANGULAR = false;

  /** @type {boolean} If true, spreads are clipped to the original shape. */
  static CLIP_TO_ROOT = false;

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

  /** @type {boolean} If true, spreads are clipped to the original shape. */
  static CLIP_TO_ROOT = true;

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

  /** @type {boolean} If true, spreads are clipped to the original shape. */
  static CLIP_TO_ROOT = true;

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

  /** @type {boolean} If true, spreads are clipped to the original shape. */
  static CLIP_TO_ROOT = true;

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

