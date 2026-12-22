/* globals
foundry,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { MODULE_ID } from "./const.js";
import { SpreadCircleGeometry, SpreadEllipseGeometry, SpreadConeGeometry, SpreadRectangleGeometry } from "./SpreadShapeGeometry.js";

export const PATCHES = {};
PATCHES.SPREAD = {};

/**
 * Allows the GM to identify regions that should have a parallax visual effect applied to them.
 */
export class SpreadRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType {
  static defineSchema() {
    return {};
  }
}

/**
 * Is this one of our enabled spread behaviors?
 * @param {RegionBehavior} behavior
 * @returns {boolean}
 */
const SPREAD_BEHAVIOR_TYPE = `${MODULE_ID}.spread`;

function isShapeBehavior(behavior) {
  return behavior.type === SPREAD_BEHAVIOR_TYPE && !behavior.disabled;
}

/**
 * Wrap for each shape that should be reflected.
 *
 * From FoundryVTT v14:
 * Create the Clipper polygon tree of this shape.
 * This function may return a single positively-orientated and non-selfintersecting Clipper path instead of a tree,
 * which is automatically converted to a Clipper polygon tree.
 * This function is called only once. It is not called if the shape is empty.
 *
 * @param {function} wrapped
 * @param {BaseShapeData[]} shapes
 * @param {object[]|null} shapeConstraints
 * @returns {ClipperLib.PolyTree|ClipperPoint[]|Point[]|number[]}
 * @protected
 * @abstract
 */
function _createClipperPolyTree(wrapped, ...args) {
  if ( this.hole
    || !(this.parent instanceof foundry.documents.RegionDocument)
    || !this.parent.behaviors.some(b => isShapeBehavior(b)) ) return wrapped(...args);

  try {
    let handler;
    switch ( this.type ) {
      case "circle":
        handler = SpreadCircleGeometry.fromShape(this, {
          wallRestriction: this.parent.restriction.enabled ? this.parent.restriction.type : "move",
          maxRecursions: 10, // TODO: Make a module CONFIG? Option in the behavior?
        });
        break;

      case "ellipse":
        handler = SpreadEllipseGeometry.fromShape(this, {
          wallRestriction: this.parent.restriction.enabled ? this.parent.restriction.type : "move",
          maxRecursions: 10, // TODO: Make a module CONFIG? Option in the behavior?
        });
        break;

      case "cone":
        handler = SpreadConeGeometry.fromShape(this, {
          wallRestriction: this.parent.restriction.enabled ? this.parent.restriction.type : "move",
          maxRecursions: 10, // TODO: Make a module CONFIG? Option in the behavior?
        });
        break;

      case "rectangle":
        handler = SpreadRectangleGeometry.fromShape(this, {
          wallRestriction: this.parent.restriction.enabled ? this.parent.restriction.type : "move",
          maxRecursions: 10, // TODO: Make a module CONFIG? Option in the behavior?
        });
        break;

      default: return wrapped(...args);
    }
    return handler.computeClipperPolyTree();
  } catch(err) {
    console.error(err);
    return wrapped(...args);
  }
}

PATCHES.SPREAD.WRAPS = {
  _createClipperPolyTree
};
