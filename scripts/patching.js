/* globals
game,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { Patcher } from "./Patcher.js";
import { PATCHES as PATCHES_ItemSheet5e } from "./ItemSheet5e.js";

// Settings
import { PATCHES as PATCHES_ClientSettings } from "./ModuleSettingsAbstract.js";
import { PATCHES as PATCHES_Autotarget } from "./AutotargetRegionBehaviorType.js";

export const PATCHES = {
  "foundry.helpers.ClientSettings": PATCHES_ClientSettings,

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
  PATCHER.registerGroup(game.system.id);
}
