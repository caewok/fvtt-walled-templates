/* globals
canvas,
foundry,
PIXI
*/
"use strict";

import { Point3d } from "./geometry/3d/Point3d.js";
import { LightWallSweep } from "./ClockwiseSweepLightWall.js";
import { WalledShapeGeometry } from "./WalledShapeGeometry.js";

const MIN_PARALLEL_EPSILON = 1e-04;
const MIN_DIST_EPSILON = 1 + MIN_PARALLEL_EPSILON;

const tmpPt = new PIXI.Point();

class AbstractReflectShapeGeometry extends WalledShapeGeometry {
  /**
   * @param {PIXI.Polygon} baseShape
   * @param {object} opts
   */
  constructor(baseShape, opts = {}) {
    opts.lastReflectedEdge ??= null;
    super(baseShape, opts);
  }

  // ----- NOTE: Static reflection calculation ----- //

  /**
   * Calculate the reflection vector Rr = Ri - 2 * N * (Ri · N) off an edge.
   */
  static reflectRayOffEdge(ray, edge, reflectionPoint) {
    if ( !reflectionPoint ) {
      const ix = foundry.utils.lineLineIntersection(ray.A, ray.B, edge.a, edge.b);
      if ( !ix ) return null;
      reflectionPoint = PIXI.Point.fromObject(ix);
    }

    const delta = edge.b.subtract(edge.a, PIXI.Point.tmp);
    const normals = [
      PIXI.Point.tmp.set(-delta.y, delta.x),
      PIXI.Point.tmp.set(delta.y, -delta.x)
    ].map(n => n.normalize(n));

    const nRefl0 = reflectionPoint.add(normals[0], PIXI.Point.tmp);
    const nRefl1 = reflectionPoint.add(normals[1], PIXI.Point.tmp);

    const N = PIXI.Point.distanceSquaredBetween(ray.A, nRefl0) < PIXI.Point.distanceSquaredBetween(ray.A, nRefl1)
      ? normals[0]
      : normals[1];

    const Ri = reflectionPoint.subtract(ray.A, PIXI.Point.tmp);
    const dot = Ri.dot(N);
    const Rr = PIXI.Point.tmp;
    Ri.subtract(N.multiplyScalar(2 * dot, Rr), Rr);

    const reflectionRay = new foundry.canvas.geometry.Ray(reflectionPoint, reflectionPoint.add(Rr));
    PIXI.Point.release(delta, normals[0], normals[1], Ri, nRefl0, nRefl1);

    return { reflectionPoint, reflectionRay, Rr };
  }

}

export class ReflectConeGeometry extends AbstractReflectShapeGeometry {

  sweepClass = LightWallSweep;

  /**
   * @param {PIXI.Polygon} baseShape
   * @param {object} opts
   * @param {number} [opts.angle=0]            Cone angle in radians
   * @param {"flat"|"rounded"|"semicircle"} [opts.curvature="flat"]   Cone type
   * @param {}
   * @param {Function} opts.shapeBuilder       Callback:
   *                                           (origin2d, remainingDist, direction, angle) => PIXI.Polygon
   */
  constructor(baseShape, opts = {}) {
    super(baseShape, opts);

    this.options.shapeBuilder = opts.shapeBuilder ?? ((origin, dist, dir) => {
      const { angle, density, gridded, curvature } = this.options;
      return this.constructor.getConeShape(dist, dir, angle, density, gridded, curvature)
        .translate(origin.x, origin.y);
    });
  }

  // ----- NOTE: Static factory methods for region shapes ----- //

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

  /** @override */
  _generateSubGeometries(sweep) { return this.#generateConeReflections(sweep); }

  #generateConeReflections(sweep) {
    const maxDist = this.distance;
    const maxDist2 = maxDist ** 2;
    const origin2d = this.origin.to2d();
    const dirRay = foundry.canvas.geometry.Ray.fromAngle(origin2d.x, origin2d.y, this.direction, maxDist);

    const {
      closestPointToSegment,
      orient2dFast,
      lineLineIntersection,
      lineSegmentIntersects,
      lineCircleIntersection
    } = foundry.utils;

    const sweepEdges = [...sweep.iterateEdges({ close: true })]
      .filter(e => !orient2dFast(e.A, e.B, origin2d).almostEqual(0))
      .map(e => ({ a: e.A, b: e.B }));

    const lastReflected = this.options.lastReflectedEdge;
    const oLastReflected = lastReflected
      ? Math.sign(orient2dFast(lastReflected.a, lastReflected.b, origin2d))
      : undefined;

    const reflectingEdges = [];
    for ( const edge of sweep.edgesEncountered ) {
      if ( lastReflected ) {
        if ( edge.id === lastReflected.id ) continue;
        if ( Math.sign(orient2dFast(edge.a, edge.b, origin2d)) === oLastReflected ) continue;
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
          edge: sweepEdge,
          id: sweepEdge.id
        });
      }
    }

    const subCones = [];
    for ( const reflectingEdge of reflectingEdges ) {
      const reflection = this.constructor.reflectRayOffEdge(dirRay, reflectingEdge);
      if ( !reflection ) continue;

      const { reflectionPoint, reflectionRay, Rr } = reflection;
      const reflectionDist = PIXI.Point.distanceBetween(origin2d, reflectionPoint);
      if ( reflectionDist <= 1 ) continue;

      const remainingDist = maxDist - reflectionDist;
      if ( remainingDist < 1 ) continue;

      // Project virtual shadow-cone origin behind the wall
      const shadowConeV = Rr.normalize().multiplyScalar(reflectionDist);
      const shadowConeOrigin = reflectionPoint.subtract(shadowConeV);
      const nextShape = this.options.shapeBuilder(
        shadowConeOrigin,
        remainingDist,
        reflectionRay.angle,
        this.options.angle
      );

      const opts = {
        ...this.options,
        level: this.options.level + 1,
        lastReflectedEdge: reflectingEdge,
        direction: reflectionRay.angle,
        origin: new Point3d(shadowConeOrigin.x, shadowConeOrigin.y, this.origin.z),
        distance: remainingDist
      };
      subCones.push(new this.constructor(nextShape, opts));
    }

    return subCones;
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

export class ReflectRayGeometry extends AbstractReflectShapeGeometry {
  /**
   * @param {PIXI.Polygon} baseShape
   * @param {object} opts
   * @param {number} [opts.width=0]            Ray width in pixels (required for "ray" mode)
   * @param {Function} opts.shapeBuilder       Callback:
   *                                           (origin2d, remainingDist, direction, angleOrWidth) => PIXI.Polygon
   */
  constructor(baseShape, opts = {}) {
    opts.width ??= 0;
    super(baseShape, opts);

    this.options.shapeBuilder = opts.shapeBuilder ?? ((origin, dist, dir) => {
      const { width, gridded } = this.options;
      return this.constructor.getRayShape(dist, dir, width, gridded)
        .translate(origin.x, origin.y);
    });
  }

  // ----- NOTE: Static factory methods for region shapes ----- //

  /**
   * From a rectangle.
   * @param {RectangleShapeData} shape
   */
  static fromRectangleShape(shape, opts = {}) {
    opts.distance ??= shape.length;
    opts.direction ??= Math.toRadians(shape.rotation);
    opts.gridded ??= shape.gridBased;
    const baseShape = this.getRectShape(opts.distance, opts.direction, opts.gridded).translate(shape.x, shape.y);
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

  /**
   * From a line.
   * @param {RectangleShapeData} shape
   */
  static fromLineShape(shape, opts = {}) {
    opts.distance ??= shape.length;
    opts.direction ??= Math.toRadians(shape.rotation);
    opts.width ??= shape.width;
    opts.gridded ??= shape.gridBased;
    const baseShape = this.getLineShape(opts.distance, opts.direction, opts.width, opts.gridded)
      .translate(shape.x, shape.y);
    opts.shapeBuilder ??= (origin, dist, dir) => {
      return this.getLineShape(dist, dir, opts.width, opts.gridded)
        .translate(origin.x, origin.y);
    };
    return new this(baseShape, {
      origin: tmpPt.set(shape.x, shape.y),
      elevation: shape.parent.elevation.top - shape.parent.elevation, // TODO: Handle elevation range; pass top and bottom.
      ...opts,
    });
  }

  /** @override */
  _generateSubGeometries(sweep) { return this.#generateRayReflection(sweep); }

  #generateRayReflection(sweep) {
    const dirRay = foundry.canvas.geometry.Ray.fromAngle(
      this.origin.x,
      this.origin.y,
      this.direction,
      this.distance
    );

    let closestEdge = null;
    for ( const edge of sweep.edgesEncountered ) {
      const ix = foundry.utils.lineSegmentIntersection(dirRay.A, dirRay.B, edge.a, edge.b);
      if ( !ix ) continue;

      const reflectionDistance = PIXI.Point.distanceBetween(this.origin, ix);
      if ( reflectionDistance <= 1 || this.distance < reflectionDistance ) continue;
      if ( closestEdge && reflectionDistance >= closestEdge._reflectionDistance ) continue;

      const cloned = edge.clone();
      cloned._reflectionPoint = PIXI.Point.fromObject(ix);
      cloned._reflectionDistance = reflectionDistance;
      closestEdge = cloned;
    }

    if ( !closestEdge ) return [];

    const reflection = this.constructor.reflectRayOffEdge(dirRay, closestEdge, closestEdge._reflectionPoint);
    if ( !reflection ) return [];

    const { reflectionRay, Rr } = reflection;
    const reflectedOrigin = PIXI.Point.tmp;
    closestEdge._reflectionPoint.add(Rr.normalize(reflectedOrigin), reflectedOrigin);

    const remainingDistance = this.distance - closestEdge._reflectionDistance;
    const nextShape = this.options.shapeBuilder(
      reflectedOrigin,
      remainingDistance,
      reflectionRay.angle,
      this.options.width
    );

    const opts = {
      ...this.options,
      level: this.options.level + 1,
      lastReflectedEdge: closestEdge,
      direction: reflectionRay.angle,
      origin: Point3d.tmp.set(reflectedOrigin.x, reflectedOrigin.y, this.origin.z),
      distance: remainingDistance
    };

    reflectedOrigin.release();
    return [new this.constructor(nextShape, opts)];
  }
}
