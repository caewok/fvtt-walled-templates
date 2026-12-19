/* globals
foundry,
PIXI
*/
"use strict";

import { Point3d } from "./geometry/3d/Point3d.js";
import { LightWallSweep } from "./ClockwiseSweepLightWall.js";
import { WalledShapeGeometry } from "./WalledShapeGeometry.js";
import { gridUnitsToPixels, pixelsToGridUnits } from "./geometry/util.js";
import { ShapeBuilder } from "./geometry/ShapeBuilder.js";

const EDGE_TOLERANCE = 1;       // PX a sweep vertex may sit off the wall line
const MIN_SEGMENT_LENGTH = 2;   // PX; ignore slivers

class AbstractReflectShapeGeometry extends WalledShapeGeometry {

  sweepClass = LightWallSweep;

  /**
   * @param {object|RegionShapeData} shapeData
   * @param {object} opts
   */
  constructor(shapeData = {}, opts = {}) {
    opts.lastReflectedEdge ??= null;
    super(shapeData, opts);
  }

  _generateSubGeometries(sweep) {
    return this._findMirrorSegments(sweep).map(segment => {
      const { origin, direction } = this.constructor.mirror(this.origin, this.direction, segment.a, segment.b);
      if ( !(Number.isFinite(origin.x)
          && Number.isFinite(origin.y)
          && Number.isFinite(direction)) ) return null;
      return new this.constructor(this.shapeData, {
        ...this.options,
        recursionLevel: this.recursionLevel + 1,
        lastReflectedEdge: segment,
        origin: Point3d.tmp.set(origin.x, origin.y, this.origin.z),
        distance: this.distance, // Measured from the virtual origin, so unchanged.
        direction,
      });
    });
  }

  // ----- NOTE: Static reflection calculation ----- //

  /**
   * Calculate the mirrored direction.
   * @param {Point3d|PIXI.Point} origin
   * @param {PIXI.Point} direction
   * @param {PIXI.Point} a
   * @param {PIXI.Point} b
   */
  static mirror(origin, direction, a, b) {
    using delta = b.subtract(a);
    using oa = origin.to2d().subtract(a);
    const t = oa.dot(delta) / delta.dot2();
    const newOrigin = PIXI.Point.tmp; // Ignores z
    // (2 * (a + t * delta)) - origin
    delta
      .multiplyScalar(t, newOrigin)
      .add(a, newOrigin)
      .multiplyScalar(2, newOrigin)
      .subtract(origin, newOrigin);
    return {
      origin: newOrigin,
      direction: (2 * Math.atan2(delta.y, delta.x)) - direction,
    };
  }
}

export class ReflectConeGeometry extends AbstractReflectShapeGeometry {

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

  _findMirrorSegments(sweep) {
    const { orient2dFast } = foundry.utils;
    using origin2d = this.origin.to2d();

    // The origin is behind the last mirror.
    // Only edges reaching past that mirror count.
    const last = this.options.lastReflectedEdge;
    const virtualSide = last ? Math.sign(orient2dFast(last.a, last.b, origin2d)) : 0;
    const isBehindLast = pt => orient2dFast(last.a, last.b, pt) * virtualSide >= 0;

    const sweepEdges = [...sweep.iterateEdges({ close: true })];
    const reflectingEdges = [];
    using wallDir = PIXI.Point.tmp;
    using pointDir = PIXI.Point.tmp;
    for ( const wall of sweep.edgesEncountered ) {
      if ( last ) {
        if ( wall.id === last.id ) continue;
        if ( isBehindLast(wall.a) && isBehindLast(wall.b) ) continue;
      }

      wall.b.subtract(wall.a, wallDir);
      const len2 = wallDir.dot2();
      if ( len2 < 1 ) continue; // Zero-length wall.
      const len = Math.sqrt(len2);

      // Signed pixel distance from the wall line.
      const dist = p => {
        p.subtract(wall.a, pointDir);
        return cross2d(pointDir, wallDir) / len; // Pixel distance.
      };

      // Position along the wall (0 to 1).
      const along = p => {
        p.subtract(wall.a, pointDir);
        return pointDir.dot(wallDir) / len2; // Needs len2 for a 0–1 fraction.
      };

      // A wall seen edge-on from the origin cannot reflect.
      if ( dist(origin2d).almostEqual(0, EDGE_TOLERANCE) ) continue;

      for ( const sweepEdge of sweepEdges ) {
        // Skip sweep edges that are NOT on the wall.
        if ( !(dist(sweepEdge.a).almostEqual(0, EDGE_TOLERANCE)
            && dist(sweepEdge.b).almostEqual(0, EDGE_TOLERANCE)) ) continue;

        const ta = along(sweepEdge.a);
        const tb = along(sweepEdge.b);
        const t0 = Math.max(0, Math.min(ta, tb));
        const t1 = Math.min(1, Math.max(ta, tb));
        if ( ((t1 - t0) * len) < MIN_SEGMENT_LENGTH ) continue;


        const a = PIXI.Point.tmp;
        const b = PIXI.Point.tmp;
        wallDir.multiplyScalar(t0, a).add(wall.a, a); // From a: wall.a + (wallDir * t0).
        wallDir.multiplyScalar(t1, b).add(wall.a, b); // From b: wall.b + (wallDir * t1)
        reflectingEdges.push({ a, b, id: wall.id });
      }
    }
    return reflectingEdges;
  }
}

export class ReflectLineGeometry extends AbstractReflectShapeGeometry {
  /**
   * @param {LineShapeData} shapeData
   * @param {object} opts
   */
  constructor(shapeData = {}, opts = {}) {
    opts.direction ??= shapeData.rotationRad ?? Math.toRadians(shapeData.rotation ?? 0);
    opts.distance ??= shapeData.length ?? gridUnitsToPixels(shapeData.lengthGridded ?? 0);
    super(shapeData, opts);
  }

  shapeBuilder(origin, distance, direction) {
    return ShapeBuilder.fromLineShape({
      ...this.shapeData,

      x: origin.x,
      y: origin.y,
      length: distance,
      rotationRad: direction,

      // Quicker to remove than to recalculate.
      lengthGridded: null,
      rotation: null,
    })[0];
  }

  static fromShape(shapeData, opts = {}) {
    // Add in grid units and radians.
    shapeData = { ...shapeData };
    shapeData.lengthGridded = pixelsToGridUnits(shapeData.length);
    shapeData.widthGridded = pixelsToGridUnits(shapeData.width);
    shapeData.rotationRad = Math.toRadians(shapeData.rotation);
    return new this(shapeData, opts);
  }

  _findMirrorSegments(sweep) {
    const ray = foundry.canvas.geometry.Ray.fromAngle(this.origin.x, this.origin.y, this.direction, this.distance);

    // The origin is behind the last mirror, so only count hits beyond that mirror.
    const last = this.options.lastReflectedEdge;
    const entry = last && foundry.utils.lineLineIntersection(ray.A, ray.B, last.a, last.b);
    const minT = (entry?.t0 ?? 0) + (1 / this.distance);

    let closest = null;
    let closestT = 1;
    for ( const edge of sweep.edgesEncountered ) {
      const ix = foundry.utils.lineSegmentIntersection(ray.A, ray.B, edge.a, edge.b);
      if ( !ix || ix.t0 <= minT || ix.t0 >= closestT ) continue;
      closest = edge;
      closestT = ix.t0;
    }
    return closest ? [{
      a: PIXI.Point.fromObject(closest.a),
      b: PIXI.Point.fromObject(closest.b),
      id: closest.id
    }] : [];
  }
}

/**
 * Cross x and y axes of two points.
 * E.g., a.x * b.y - b.x * a.y or equally, a.x * b.y - a.y * b.x
 * @param {PIXI.Point} a
 * @param {PIXI.Point} b
 * @returns {number}
 */
function cross2d(a, b) { return (a.x * b.y) - (b.x * a.y); }
