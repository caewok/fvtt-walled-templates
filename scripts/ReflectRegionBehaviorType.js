/* globals
foundry,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { MODULE_ID } from "./const.js";
import { ReflectRayGeometry, ReflectConeGeometry } from "./ReflectShapeGeometry.js";

export const PATCHES = {};
PATCHES.REFLECT = {};

/**
 * Allows the GM to identify regions that should have a parallax visual effect applied to them.
 */
export class ReflectRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType {
  static defineSchema() {
    return {};
  }
}


/**
 * Wrap for each shape that should be reflected.
 *
 * From FoundryVTT v14:
 * Create the Clipper polygon tree of this shape.
 * This function may return a single positively-orientated and non-selfintersecting Clipper path instead of a tree,
 * which is automatically converted to a Clipper polygon tree.
 * This function is called only once. It is not called if the shape is empty.
 * @returns {ClipperLib.PolyTree|ClipperPoint[]|Point[]|number[]}
 * @protected
 * @abstract
 */
function _createClipperPolyTree(wrapped) {
  if ( this.hole
    || !this.parent.behaviors.some(b => b.type === `${MODULE_ID}.reflect`) ) return wrapped();

  let polys;
  try {
    let handler;
    switch ( this.type ) {
      case "rectangle":
        handler = ReflectRayGeometry.fromRectangleShape(this, {
          wallRestriction: "move", // TODO: Allow selection of restriction type in behavior.
          maxRecursions: 10, // TODO: Make a module CONFIG? Option in the behavior?
        });
        break;

      case "line":
        handler = ReflectRayGeometry.fromLineShape(this, {
          wallRestriction: "move", // TODO: Allow selection of restriction type in behavior.
          maxRecursions: 10, // TODO: Make a module CONFIG? Option in the behavior?
        });
        break;

      case "cone":
        handler = ReflectConeGeometry.fromConeShape(this, {
          wallRestriction: "move", // TODO: Allow selection of restriction type in behavior.
          maxRecursions: 10, // TODO: Make a module CONFIG? Option in the behavior?
        });
        break;

      default: return wrapped();
    }
    polys = handler.computePolygons();
  } catch(err) {
    console.error(err);
    return wrapped();
  }

  if ( polys.length > 1 ) console.warn("ReflectRegionBehaviorType|More than one polygon generated.", { polys });
  return [...polys[0].iteratePoints()];
}

PATCHES.REFLECT.WRAPS = {
  _createClipperPolyTree
};
