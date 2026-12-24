/* globals
foundry,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { MODULE_ID } from "./const.js";

export const PATCHES = {};
PATCHES.BASIC = {};

const BEHAVIOR_TYPES = new Set([`${MODULE_ID}.reflect`, `${MODULE_ID}.spread`]);

/**
 * Is this one of our enabled spread/reflect behaviors?
 * @param {RegionBehavior} behavior
 * @returns {boolean}
 */
function isShapeBehavior(behavior) { return BEHAVIOR_TYPES.has(behavior.type) && !behavior.disabled; }

/**
 * Wrap RegionDocument#_createClipperPolyTree.
 *
 * Foundry applies a region's wall restriction here, by intersecting each shape with a wall sweep taken from the
 * shape's origin. That would undo the spread/reflect geometry, which already accounts for walls using the region's
 * restriction type. So, for regions with a spread/reflect behavior, hide `restriction.enabled` while the tree is
 * built. The stored restriction (and so the region config, validation and `restriction.type`) is untouched.
 *
 * The wrapped method is synchronous, so the flag is always restored before anything else can read it.
 * @param {function} wrapped
 * @param {BaseShapeData[]} shapes
 * @param {object[]|null} shapeConstraints
 * @returns {ClipperLib.PolyTree}
 */
function _createClipperPolyTree(wrapped, shapes, shapeConstraints) {
  const restriction = this.restriction;
  if ( !restriction?.enabled || !this.behaviors.some(isShapeBehavior) ) return wrapped(shapes, shapeConstraints);

  restriction.enabled = false;
  try {
    return wrapped(shapes, shapeConstraints);
  } finally {
    restriction.enabled = true;
  }
}

PATCHES.BASIC.WRAPS = {
  _createClipperPolyTree,
};

/**
 * Refresh the geometry when a spread/reflect behavior is added, removed, enabled or disabled.
 * Foundry caches each shape's tree and the region's tree, and does not clear them for behavior changes.
 * @param {RegionBehavior} behavior
 */
function refreshForBehavior(behavior) {
  if ( !BEHAVIOR_TYPES.has(behavior.type) ) return;
  const region = behavior.parent;
  if ( !(region instanceof foundry.documents.RegionDocument) ) return;
  for ( const shape of region.shapes ) shape._onShapeChange(); // Clears the shape's cached trees.
  region._clearPolygonTree();
}

PATCHES.BASIC.HOOKS = {
  createRegionBehavior: refreshForBehavior,
  updateRegionBehavior: refreshForBehavior,
  deleteRegionBehavior: refreshForBehavior,
};
