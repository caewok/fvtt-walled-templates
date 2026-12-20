/* globals
foundry,
game,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { MODULE_ID } from "./const.js";
import { Patcher } from "./Patcher.js";
import { PATCHES as PATCHES_ItemSheet5e } from "./ItemSheet5e.js";

// Settings
import { PATCHES as PATCHES_ClientSettings } from "./ModuleSettingsAbstract.js";

// Region Behaviors
import { PATCHES as PATCHES_Autotarget } from "./AutotargetRegionBehaviorType.js";
import { PATCHES as PATCHES_Reflect } from "./ReflectRegionBehaviorType.js";
import { PATCHES as PATCHES_Spread } from "./SpreadRegionBehaviorType.js";
import { ClipperPaths } from "./geometry/ClipperPaths.js"; // Cannot use CONFIG b/c not yet loaded.

// Combine the cone methods, because only one can be registered.
function combinedFn(wrapped) {
  if ( this.hole
    || !(this.parent instanceof foundry.documents.RegionDocument) ) return wrapped();

  const hasReflect = this.parent.behaviors.some(b => b.type === `${MODULE_ID}.reflect`);
  const hasSpread = this.parent.behaviors.some(b => b.type === `${MODULE_ID}.spread`);
  if ( hasSpread && hasReflect ) {
    const spreadPoly = PATCHES_Spread.SPREAD.WRAPS._createClipperPolyTree.call(this, wrapped);
    const reflectPoly = PATCHES_Reflect.REFLECT.WRAPS._createClipperPolyTree.call(this, wrapped);
    const polys = ClipperPaths.unionPolygons([spreadPoly, reflectPoly]);

    // TODO: Fix so it returns a PolyTree.
    if ( polys.length > 1 ) console.warn("Reflect + Spread|More than one polygon generated.", { polys });
    return [...polys[0].iteratePoints()];

  } else if ( hasSpread ) return PATCHES_Spread.SPREAD.WRAPS._createClipperPolyTree.call(this, wrapped);
  else if ( hasReflect ) return PATCHES_Reflect.REFLECT.WRAPS._createClipperPolyTree.call(this, wrapped);
  else return wrapped();
};

const PATCHES_Cone = {
  CONE: {
    WRAPS: { _createClipperPolyTree: combinedFn },
  },
};


export const PATCHES = {
  "foundry.helpers.ClientSettings": PATCHES_ClientSettings,

  // Reflect shapes.
  "foundry.data.LineShapeData": PATCHES_Reflect,

  // Spread shapes.
  "foundry.data.CircleShapeData": PATCHES_Spread,
  "foundry.data.EllipseShapeData": PATCHES_Spread,
  "foundry.data.RectangleShapeData": PATCHES_Spread,

  // Both
  "foundry.data.ConeShapeData": PATCHES_Cone, // Fails: foundry.utils.mergeObject(PATCHES_Spread, PATCHES_Reflect),

  // Hooks only.
  Autotarget: PATCHES_Autotarget,
};


const SYSTEM_PATCHES = {
  dnd5e: {
    "dnd5e.applications.item.ItemSheet5e": PATCHES_ItemSheet5e,
  },
};


export const PATCHER = new Patcher();


export function initializePatching() {
  PATCHER.addPatchesFromRegistrationObject(PATCHES);
  if ( Object.hasOwn(SYSTEM_PATCHES, game.system.id) ) {
    PATCHER.addPatchesFromRegistrationObject(SYSTEM_PATCHES[game.system.id]);
  }

  PATCHER.registerGroup("BASIC");
  PATCHER.registerGroup("AUTOTARGET");
  PATCHER.registerGroup("REFLECT");
  PATCHER.registerGroup("SPREAD");
  PATCHER.registerGroup("CONE");
  PATCHER.registerGroup(game.system.id);
}
