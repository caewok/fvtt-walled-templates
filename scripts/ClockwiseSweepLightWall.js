/* globals
canvas,
foundry,
PIXI,
*/
"use strict";

import { ClockwiseSweepShape } from "./ClockwiseSweepShape.js";
import { MODULE_ID } from "./const.js";

/**
 * Extend Clockwise Sweep to sweep using a distant origin point to simulate a light wall.
 * As the origin point is extended backwards, the sweep is close to horizontal lines.
 */
export class LightWallSweep extends ClockwiseSweepShape {

  static SIDE_TOLERANCE = 1; // PX

  /**
   * Is the origin contained within the canvas bounds?
   * @type {boolean}
   */
  #originContained = true;

  /**
   * Compute the polygon using the origin and configuration options.
   * Unlike super.compute, this version permits origins outside canvas bounds.
   * @returns {PointSourcePolygon}    The computed polygon
   * @override
   */
  compute() {
    if ( !this.#originContained ) {
      // Lie to the parent class about the origin.
      // So we can avoid overriding the entire compute.
      const canvasCenter = canvas.dimensions.rect.center;
      this.origin.x = canvasCenter.x;
      this.origin.y = canvasCenter.y;
    }
    return super.compute();
  }

  /**
   * Perform the implementation-specific computation.
   * Revert the origin from the temporary setting.
   * @protected
   */
  _compute() {
    if ( !this.#originContained ) {
      this.origin.x = this.config.lightWallOrigin.x;
      this.origin.y = this.config.lightWallOrigin.y;
    }
    super._compute();
  }

  /**
   * Construct a set of outer boundary edges from a rectangle.
   */
  _boundaryEdgesFromRectangle(rect) {
    // From CanvasEdges##defineBoundaries
    const define = (type, r) => {
      const top = new foundry.canvas.geometry.edges.Edge({x: r.x, y: r.y}, {x: r.right, y: r.y}, {id: `${type}Top`, type});
      const right = new foundry.canvas.geometry.edges.Edge({x: r.right, y: r.y}, {x: r.right, y: r.bottom}, {id: `${type}Right`, type});
      const bottom = new foundry.canvas.geometry.edges.Edge({x: r.right, y: r.bottom}, {x: r.x, y: r.bottom}, {id: `${type}Bottom`, type});
      const left = new foundry.canvas.geometry.edges.Edge({x: r.x, y: r.bottom}, {x: r.x, y: r.y}, {id: `${type}Left`, type});
      return [top, right, bottom, left];
    };
    return define(`${MODULE_ID}.${this.config.source.sourceId}`, rect);
  }

  /**
   * Add canvas boundaries or larger boundaries, depending on where the origin is.
   * @override
   */
  _identifyEdges() {
    super._identifyEdges();
    if ( this.#originContained ) return;

    // Construct a new boundary rectangle.
    const rect = canvas.dimensions.rect;
    const xMinMax = Math.minMax(this.origin.x, rect.left, rect.right);
    const yMinMax = Math.minMax(this.origin.y, rect.top, rect.bottom);
    const encompassingRect = new PIXI.Rectangle(
      xMinMax.min - 2,
      yMinMax.min - 2,
      xMinMax.max - xMinMax.min + 4,
      yMinMax.max - yMinMax.min + 4
    );
    this._boundaryEdgesFromRectangle(encompassingRect).forEach(edge => this.edges.add(edge));
  }

  /**
   * Test whether a wall should be included in the computed polygon for a given origin and type
   * Skip all boundary walls if the origin is outside the boundary rectangle.
   * Eliminate all walls within the exclusionary triangle.
   * @param {Edge} edge                     The Edge being considered
   * @param {Record<EdgeType, {priority: number, mode: 0|1|2}>} edgeTypes Which types of edges are being used?
   * @returns {boolean}                     Should the edge be included?
   * @protected
   */
  _testEdgeInclusion(edge, edgeTypes) {
    if ( !this.#originContained && (edge.type === "innerBounds" || edge.type === "outerBounds") ) return false;
    if ( !super._testEdgeInclusion(edge, edgeTypes) ) return false;

    // Eliminate all edges on the same side as origin is to a|b
    const { exclusionarySide, exclusionaryTriangle, lightWall, lightWallLength } = this.config;
    if ( edge.id === lightWall.id ) return false;

    // Edges on the origin's side of the mirror line, or on the line, are excluded.
    // orient2dFast(a, b, pt) equals the length of a–b times the signed distance from pt to the line.
    // Dividing by lightWallLength gives pixels. Any wall within 1 px of the line, or entirely
    // on the origin side, is excluded. That covers the reflecting wall itself and collinear neighbors.
    // A wall that starts on the mirror line and extends beyond it is still included.
    const triPts = exclusionaryTriangle.points;
    const a = { x: triPts[2], y: triPts[3] };
    const b = { x: triPts[4], y: triPts[5] };
    const originSide = pt =>
      ((foundry.utils.orient2dFast(a, b, pt) * exclusionarySide) > -this.constructor.SIDE_TOLERANCE);
    if ( originSide(edge.a) && originSide(edge.b) ) return false;
    return !exclusionaryTriangle.lineSegmentIntersects(edge.a, edge.b, { inside: true });
  }

  /**
   * Add config for the wall of interest.
   * Walls between the origin and the wall will be ignored.
   * @inheritDoc
   */
  initialize(origin, config) {
    super.initialize(origin, config);
    const cfg = this.config;

    if ( !cfg.lightWall ) return console.error("LightWallSweep requires a wall!");
    if ( cfg.lightWall instanceof foundry.canvas.placeables.Wall ) cfg.lightWall = cfg.lightWall.edge;

    const { a, b } = cfg.lightWall;
    cfg.lightWallLength = PIXI.Point.distanceBetween(a, b);
    cfg.exclusionaryTriangle = new PIXI.Polygon(origin, a, b);
    cfg.exclusionarySide = Math.sign(foundry.utils.orient2dFast(a, b, origin));

    const av = a.subtract(origin);
    const bv = b.subtract(origin);

    const boundary = new PIXI.Polygon(
      a,
      a.add(av.normalize(av).multiplyScalar(cfg.radius, av), av),
      b.add(bv.normalize(bv).multiplyScalar(cfg.radius, bv), bv),
      b
    );
    av.release();
    bv.release();
    cfg.boundaryShapes.push(boundary);
    this.#originContained = canvas.dimensions.rect.contains(origin);
    this.config.lightWallOrigin = foundry.utils.duplicate(origin);
  }
}
