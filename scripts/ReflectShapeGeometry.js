/* globals
canvas,
foundry,
PIXI
*/
"use strict";

import { Point3d } from "./geometry/3d/Point3d.js";
import { LightWallSweep } from "./ClockwiseSweepLightWall.js";
import { WalledShapeGeometry } from "./WalledShapeGeometry.js";
import { gridUnitsToPixels, pixelsToGridUnits } from "./geometry/util.js";
import { ShapeBuilder } from "./geometry/ShapeBuilder.js";

const MIN_PARALLEL_EPSILON = 1e-04;
const MIN_DIST_EPSILON = 1 + MIN_PARALLEL_EPSILON;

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
    const maxDist = this.distance;
    const maxDist2 = maxDist ** 2;
    const origin2d = this.origin.to2d();
    const dirRay = foundry.canvas.geometry.Ray.fromAngle(origin2d.x, origin2d.y, this.direction, maxDist);

    const {
      closestPointToSegment,
      orient2dFast,
      lineCircleIntersection
    } = foundry.utils;

    const sweepEdges = [...sweep.iterateEdges({ close: true })]
      .filter(e => !orient2dFast(e.a, e.b, origin2d).almostEqual(0));

    // The origin is behind the last mirror.
    // Only edges reaching past that mirror count.
    const last = this.options.lastReflectedEdge;
    const virtualSide = last ? Math.sign(orient2dFast(last.a, last.b, origin2d)) : 0;
    const isBehindLast = pt => orient2dFast(last.a, last.b, pt) * virtualSide >= 0;

    const reflectingEdges = [];
    for ( const edge of sweep.edgesEncountered ) {
      if ( last ) {
        if ( edge.id === last.id ) continue;
        if ( isBehindLast(edge.a) && isBehindLast(edge.b) ) continue;
      }

      const closestPt = closestPointToSegment(origin2d, edge.a, edge.b);
      if ( PIXI.Point.distanceSquaredBetween(origin2d, closestPt) > maxDist2 ) continue;

      const circleIx = lineCircleIntersection(edge.a, edge.b, origin2d, maxDist - 2);
      const numIx = circleIx.intersections.length;
      const edgeA = (!numIx || circleIx.aInside)
        ? new PIXI.Point(edge.a.x, edge.a.y)
        : new PIXI.Point(circleIx.intersections[0].x, circleIx.intersections[0].y);
      const edgeB = (!numIx || circleIx.bInside)
        ? new PIXI.Point(edge.b.x, edge.b.y)
        : new PIXI.Point(circleIx.intersections.at(-1).x, circleIx.intersections.at(-1).y);

      const oWallA = orient2dFast(dirRay.A, dirRay.B, edgeA);
      const oWallB = orient2dFast(dirRay.A, dirRay.B, edgeB);
      const [leftWallPt, rightWallPt] = oWallA > oWallB ? [edgeA, edgeB] : [edgeB, edgeA];

      for ( const sweepEdge of sweepEdges ) {
        const oEdgeA = orient2dFast(dirRay.A, dirRay.B, sweepEdge.a);
        const oEdgeB = orient2dFast(dirRay.A, dirRay.B, sweepEdge.b);
        const [leftEdgePt, rightEdgePt] = oEdgeA > oEdgeB
          ? [sweepEdge.a, sweepEdge.b]
          : [sweepEdge.b, sweepEdge.a];

        const leftIx = this.#findConeEdgeIntersection(
          origin2d,
          maxDist,
          leftWallPt,
          rightWallPt,
          leftEdgePt,
          rightEdgePt
        );
        if ( !leftIx || leftIx.t0 > MIN_DIST_EPSILON ) continue;

        const rightIx = this.#findConeEdgeIntersection(
          origin2d,
          maxDist,
          leftWallPt,
          rightWallPt,
          rightEdgePt,
          leftEdgePt
        );
        if ( !rightIx || rightIx.t0 > MIN_DIST_EPSILON ) continue;

        reflectingEdges.push({
          a: PIXI.Point.fromObject(leftIx),
          b: PIXI.Point.fromObject(rightIx),
          id: edge.id
        });
      }
    }
    return reflectingEdges;
  }

  #findConeEdgeIntersection(origin, maxDist, wallA, wallB, targetEdgePt, otherEdgePt) {
    const { lineSegmentIntersects, lineLineIntersection } = foundry.utils;
    if ( targetEdgePt.almostEqual(wallA, MIN_DIST_EPSILON) ) {
      return { x: targetEdgePt.x, y: targetEdgePt.y, t0: 1 };
    }
    if ( lineSegmentIntersects(origin, origin.towardsPoint(wallA, maxDist), targetEdgePt, otherEdgePt) ) {
      return lineLineIntersection(origin, wallA, targetEdgePt, otherEdgePt);
    }
    if ( lineSegmentIntersects(origin, origin.towardsPoint(targetEdgePt, maxDist), wallA, wallB) ) {
      return lineLineIntersection(origin, targetEdgePt, wallA, wallB);
    }
    return null;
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
    return closest ? [{ a: PIXI.Point.fromObject(closest.a), b: PIXI.Point.fromObject(closest.b), id: closest.id }] : [];
  }
}
