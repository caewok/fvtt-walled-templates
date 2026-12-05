/* globals
game,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { Patcher } from "./Patcher.js";
import { PATCHES as PATCHES_ItemSheet5e } from "./ItemSheet5e.js";

// Settings
import { PATCHES as PATCHES_ClientSettings } from "./ModuleSettingsAbstract.js";

// Region Behaviors
import { PATCHES as PATCHES_Autotarget } from "./AutotargetRegionBehaviorType.js";
import { PATCHES as PATCHES_Reflect } from "./ReflectRegionBehaviorType.js";
import { PATCHES as PATCHES_Spread } from "./SpreadRegionBehaviorType.js";


export const PATCHES = {
  "foundry.helpers.ClientSettings": PATCHES_ClientSettings,

  // Reflect shapes.
  "foundry.data.ConeShapeData": PATCHES_Reflect,
  "foundry.data.RectangleShapeData": PATCHES_Reflect,
  "foundry.data.LineShapeData": PATCHES_Reflect,

  // Spread shapes.
  "foundry.data.ConeShapeData": PATCHES_Spread,
  "foundry.data.CircleShapeData": PATCHES_Spread,
  "foundry.data.EllipseShapeData": PATCHES_Spread,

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
  PATCHER.registerGroup(game.system.id);
}
