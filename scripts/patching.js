/* globals
canvas,
game,
ui,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { Settings as ModuleSettings } from "./settings.js";
import { Patcher } from "./Patcher.js";
import { PATCHES as PATCHES_ItemSheet5e } from "./ItemSheet5e.js";

// Settings
import { PATCHES as PATCHES_ClientSettings } from "./ModuleSettingsAbstract.js";

export const PATCHES = {
  "foundry.helpers.ClientSettings": PATCHES_ClientSettings,
};


const SYSTEM_PATCHES = {
  dnd5e: {
    "dnd5e.applications.item.ItemSheet5e": PATCHES_ItemSheet5e,
  },
}


export const PATCHER = new Patcher();


export function initializePatching() {
  PATCHER.addPatchesFromRegistrationObject(PATCHES);
  if ( Object.hasOwn(SYSTEM_PATCHES, game.system.id) ) PATCHER.addPatchesFromRegistrationObject(SYSTEM_PATCHES[game.system.id]);

  PATCHER.registerGroup("BASIC");
  PATCHER.registerGroup(game.system.id);
}
