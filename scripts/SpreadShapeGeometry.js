/* globals
canvas,
foundry,
PIXI
*/
"use strict";

import { Point3d } from "./geometry/3d/Point3d.js";
import { WalledShapeGeometry } from "./WalledShapeGeometry.js";

const tmpPt = new PIXI.Point();

export class AbstractSpreadShapeGeometry extends WalledShapeGeometry {
  /**
   * @param {PIXI.Polygon|PIXI.Circle|PIXI.Rectangle} baseShape
   * @param {object} opts
   * @param {Function} opts.shapeBuilder   Callback: (origin2d, remainingDistance, direction) => PIXI.Shape
   * @param {number} [opts.cornerSpacer=10] Pixel offset away from wall corner to prevent sweep clipping
   * @param {boolean} [opts.isRectangular=false] If true, splits corner spreads into 4 directional quadrants
   */
  constructor(baseShape, opts = {}) {
    opts.cornerSpacer ??= 10;
    opts.isRectangular ??= false;
    super(baseShape, opts);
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
    const corner = PIXI.Point.invertKey(cornerKey);
    const origin2d = this.origin.to2d();

    // If rectangular, ensure corner is inside current bounds
    if ( this.options.isRectangular && !this.baseShape.getBounds().contains(corner.x, corner.y) ) {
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

    const extendedCorner = extendCornerFromWalls(
      cornerKey,
      edgesEncountered,
      origin2d,
      this.options.cornerSpacer
    );
    const remainingDistance = this.distance - dist;
    const newOrigin = Point3d.tmp.set(extendedCorner.x, extendedCorner.y, this.origin.z);

    if ( this.options.isRectangular ) {
      return this.#buildRectangularSpreads(newOrigin, remainingDistance);
    }

    const nextShape = this.options.shapeBuilder(extendedCorner, remainingDistance, this.direction);
    const opts = {
      ...this.options,
      level: this.options.level + 1,
      origin: newOrigin,
      distance: remainingDistance
    };

    extendedCorner.release();
    corner.release();
    return [new this.constructor(nextShape, opts)];
  }

  #buildRectangularSpreads(newOrigin, remainingDistance) {
    const enclosingFrame = this.baseShape.getBounds();
    const origin2d = newOrigin.to2d();
    const spreads = [];

    for ( let i = 0; i < 4; i += 1 ) {
      const dir = Math.normalizeRadians(this.direction + (Math.PI * 0.5 * i));
      const rawShape = this.options.shapeBuilder(origin2d, remainingDistance, dir);
      const ixBounds = rawShape.getBounds().intersection(enclosingFrame);
      if ( ixBounds.width <= 0 || ixBounds.height <= 0 ) continue;

      const opts = {
        ...this.options,
        level: this.options.level + 1,
        origin: newOrigin.clone(),
        direction: dir,
        distance: Math.hypot(ixBounds.width, ixBounds.height)
      };
      spreads.push(new this.constructor(ixBounds, opts));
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
  ccw.A.add(dir.multiplyScalar(cornerSpacer, outPoint), outPoint);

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
  /**
   * @param {PIXI.Polygon} baseShape
   * @param {object} opts
   * @param {Function} opts.shapeBuilder   Callback: (origin2d, remainingDistance, direction) => PIXI.Shape
   * @param {number} [opts.cornerSpacer=10] Pixel offset away from wall corner to prevent sweep clipping
   */
  constructor(baseShape, opts = {}) {
    opts.isRectangular = false;
    super(baseShape, opts);

    opts.shapeBuilder ??= (origin, dist, dir) => {
      const { angle, density, gridded, curvature } = this.options;
      this.constructor.getConeShape(dist, dir, angle, density, gridded, curvature)
        .translate(origin.x, origin.y);
    };
  }

  /**
   * From a cone.
   * @param {ConeShapeData} shape
   */
  static fromConeShape(shape, opts = {}) {
    opts.distance ??= shape.radius;
    opts.direction ??= Math.toRadians(shape.rotation);
    opts.angle ??= Math.toRadians(shape.angle);
    opts.density ??= PIXI.Circle.approximateVertexDensity(Math.max(opts.distance, canvas.grid.size));
    opts.curvature ??= shape.curvature;
    opts.gridded ??= shape.gridBased;
    const baseShape = this.getConeShape(opts.distance, opts.direction, opts.angle, opts.density, opts.gridded)
      .translate(shape.x, shape.y);
    opts.shapeBuilder ??= (origin, dist, dir) => {
      return this.getConeShape(dist, dir, opts.angle, opts.density, opts.gridded)
        .translate(origin.x, origin.y);
    };
    return new this(baseShape, {
      origin: tmpPt.set(shape.x, shape.y),
      elevation: shape.parent.elevation.top - shape.parent.elevation, // TODO: Handle elevation range; pass top and bottom.
      ...opts,
    });
  }
}

export class SpreadCircleGeometry extends AbstractSpreadShapeGeometry {
  /**
   * @param {PIXI.Polygon|PIXI.Circle} baseShape
   * @param {object} opts
   * @param {Function} opts.shapeBuilder   Callback: (origin2d, remainingDistance, direction) => PIXI.Shape
   * @param {number} [opts.cornerSpacer=10] Pixel offset away from wall corner to prevent sweep clipping
   */
  constructor(baseShape, opts = {}) {
    opts.isRectangular = false;
    super(baseShape, opts);

    opts.shapeBuilder ??= (origin, dist) => this.constructor.getCircleShape(dist, this.options.gridded)
      .translate(origin.x, origin.y);
  }

  /**
   * From a circle.
   * @param {CircleShapeData} shape
   */
  static fromCircleShape(shape, opts = {}) {
    opts.distance ??= shape.radius;
    opts.gridded ??= shape.gridBased;
    const baseShape = this.getCircleShape(opts.distance, opts.gridded).translate(shape.x, shape.y);
    opts.shapeBuilder ??= (origin, dist, dir) => {
      return this.getCircleShape(dist, opts.gridded)
        .translate(origin.x, origin.y);
    };
    return this(baseShape, {
      origin: tmpPt.set(shape.x, shape.y),
      elevation: shape.parent.elevation.top - shape.parent.elevation, // TODO: Handle elevation range; pass top and bottom.
      ...opts,
    });
  }
}

export class SpreadEllipseGeometry extends AbstractSpreadShapeGeometry {
  /**
   * @param {PIXI.Polygon|PIXI.Ellipse|PIXI.Circle} baseShape
   * @param {object} opts
   * @param {Function} opts.shapeBuilder   Callback: (origin2d, remainingDistance, direction) => PIXI.Shape
   * @param {number} [opts.cornerSpacer=10] Pixel offset away from wall corner to prevent sweep clipping
   */
  constructor(baseShape, opts = {}) {
    opts.radiusX ??= opts.distance ?? opts.radius ?? 1;
    opts.radiuxY ??= opts.distance ?? opts.radius ?? 1;
    opts.ratioX = opts.radiusX > opts.radiusY ? 1 : opts.radiusX / opts.radiusY;
    opts.ratioY = opts.radiusY > opts.radiusX ? 1 : opts.radiusY / opts.radiusX;
    opts.isRectangular = true;
    super(baseShape, opts);

    opts.shapeBuilder ??= (origin, dist, dir) => {
      const { ratioX, ratioY, gridded } = this.options;
      const radiusX = dist * ratioX;
      const radiusY = dist * ratioY;
      return this.constructor.getEllipseShape(radiusX, radiusY, dir, gridded)
        .translate(origin.x, origin.y);
    };
  }

  /**
   * From an ellipse.
   * @param {EllipseShapeData} shape
   */
  static fromEllipseShape(shape, opts = {}) {
    opts.radiusX ??= shape.radiusX;
    opts.radiuxY ??= shape.radiusY;
    opts.ratioX = opts.radiusX > opts.radiusY ? 1 : opts.radiusX / opts.radiusY;
    opts.ratioY = opts.radiusY > opts.radiusX ? 1 : opts.radiusY / opts.radiusX;
    opts.distance ??= Math.max(opts.radiusX, opts.radiusY);
    opts.gridded ??= shape.gridBased;
    const baseShape = this.getEllipseShape(opts.radiusX, opts.radiusY, opts.distance, opts.gridded)
      .translate(shape.x, shape.y);
    opts.shapeBuilder ??= (origin, dist, dir) => {
      const { ratioX, ratioY, gridded } = this.options;
      const radiusX = dist * ratioX;
      const radiusY = dist * ratioY;
      return this.constructor.getEllipseShape(radiusX, radiusY, dir, gridded)
        .translate(origin.x, origin.y);
    };
    return this(baseShape, {
      origin: tmpPt.set(shape.x, shape.y),
      elevation: shape.parent.elevation.top - shape.parent.elevation, // TODO: Handle elevation range; pass top and bottom.
      ...opts,
    });
  }
}

export class SpreadRectangleGeometry extends AbstractSpreadShapeGeometry {
  /**
   * @param {PIXI.Polygon|PIXI.Rectangle} baseShape
   * @param {object} opts
   * @param {Function} opts.shapeBuilder   Callback: (origin2d, remainingDistance, direction) => PIXI.Shape
   * @param {number} [opts.cornerSpacer=10] Pixel offset away from wall corner to prevent sweep clipping
   */
  constructor(baseShape, opts = {}) {
    opts.isRectangular = true;
    super(baseShape, opts);

    opts.shapeBuilder ??= (origin, dist) => {
      const { direction, gridded } = this.options;
      this.constructor.getRectShape(dist, direction, gridded)
        .translate(origin.x, origin.y);
    };
  }

  /**
   * From a rectangle.
   * @param {RectangleShapeData} shape
   */
  static fromRectangleShape(shape, opts = {}) {
    opts.distance ??= shape.length;
    opts.direction ??= Math.toRadians(shape.rotation);
    opts.gridded ??= shape.gridBased;
    const baseShape = this.getRectShape(opts.distance, opts.direction, opts.gridded);
    opts.shapeBuilder ??= (origin, dist, dir) => {
      return this.getRectShape(dist, dir, opts.gridded)
        .translate(origin.x, origin.y);
    };
    return this(baseShape, {
      origin: tmpPt.set(shape.x, shape.y),
      elevation: shape.parent.elevation.top - shape.parent.elevation, // TODO: Handle elevation range; pass top and bottom.
      ...opts,
    });
  }
}

