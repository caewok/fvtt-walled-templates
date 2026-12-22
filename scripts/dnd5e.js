/* globals
canvas,
foundry,
fromUuidSync,
game,
PIXI,
*/
"use strict";

import { MODULE_ID, FLAGS, LABELS } from "./const.js";
import { Settings } from "./settings.js";

export const SYSTEM_PATCHES = {};
const PATCHES = SYSTEM_PATCHES.dnd5e = {};

/**
 * Per-spell / per-activity "Walls block template" setting for dnd5e on Foundry v14.
 *
 * - Adds a "Walls Block Area" select to the "Area" fieldset of
 *     (a) the item sheet (spell details), stored as an item flag, and
 *     (b) the activity sheet (Activation: Targeting), stored on the activity
 *         in a namespaced schema field.
 * - When the area Region is placed/created, applies region.restriction
 *   {enabled: true, type} using the chosen value.
 *
 * Requires: libWrapper.
 */

/** Order follows Foundry's wall restriction options. "" = no restriction. */
const WALLS_BLOCK_CHOICES = ["", "darkness", "light", "move", "sight", "sound"];
const WALLS_BLOCK_FIELD = "wallRestriction";

// ----- NOTE: Setup ----- //

/**
 * Read the module flag from a document that may not have getFlag.
 * @param {Document} doc
 * @returns {*|undefined}
 */
function readFlag(doc, value) { return doc?.flags?.[MODULE_ID]?.[value]; }

// ----- NOTE: Reading the setting ----- //

/** @type {string|undefined} Undefined = no setting stored, so leave default. */
let pendingRestriction;

function restrictionData(type) { return type === "" ? { enabled: false } : { enabled: true, type }; }

/**
 * Wall restriction chosen for an activity, falling back to the item's setting
 * when the activity does not override the item's target.
 * @param {Activity} activity
 * @returns {string}  "" or one of WALLS_BLOCK_CHOICES
 */
function getActivityRestriction(activity) {
  if ( !activity ) return undefined;

  // Activities only use their own Area when "override" is set on the target.
  return readFlag(activity.target?.override ? activity : activity.item, WALLS_BLOCK_FIELD);
}

// ----- NOTE: Applying setting on creation ---- //

function preCreateMeasuredTemplate(activity, config) {
  pendingRestriction = getActivityRestriction(activity);
}

function createMeasuredTemplate(activity, regionData) {
  const type = getActivityRestriction(activity);
  if ( type === undefined ) return;
  for ( const d of regionData ) foundry.utils.mergeObject(d, { restriction: restrictionData(type) });
}

/**
 * Apply the restriction to the placement preview so the preview is clipped by walls too.
 */
function placeRegions(wrapped, dataArray, ...args) {
  const type = pendingRestriction;
  pendingRestriction = undefined;
  if ( type !== undefined && Array.isArray(dataArray) ) {
    const restriction = restrictionData(type);
    dataArray = dataArray.map(d => {
      const changes = { restriction };
      const hasLevels = !!(d.levels?.length || d.levels?.size);
      if ( restriction.enabled && !hasLevels && canvas.level ) changes.levels = [canvas.level.id];
      return foundry.utils.mergeObject(d, changes, { inplace: false });
    });
  }
  return wrapped(dataArray, ...args);
}

PATCHES["foundry.canvas.layers.RegionLayer"] = { dnd5e: { WRAPS: { placeRegions } } };

PATCHES.Region = {
  dnd5e: { HOOKS:
    {
      "dnd5e.preCreateMeasuredTemplate": preCreateMeasuredTemplate,
      "dnd5e.createMeasuredTemplate": createMeasuredTemplate,
    }
  }
};

// ----- NOTE: Sheet injection ----- //

function renderApplicationV2(app, element) {
  const activity = app.activity ?? null;
  const item = activity ? null : (app.document?.documentName === "Item" ? app.document : null);
  if (!(activity || item) ) return;

  // Find the Area fieldset via the template type select, which is locale independent.
  const selector = activity
    ? '[name="target.template.type"]'
    : '[name="system.target.template.type"]';
  const fieldset = element.querySelector(selector)?.closest("fieldset");
  if (!fieldset || fieldset.querySelector(`[data-${MODULE_ID}-field]`)) return;

  const { createSelectInput, createFormGroup } = foundry.applications.fields;
  const name = `flags.${MODULE_ID}.${WALLS_BLOCK_FIELD}`;
  const doc = activity ?? item;
  const value = readFlag(doc, WALLS_BLOCK_FIELD) ?? "move"; // Default for dnd5e is restricted move walls.

  const input = createSelectInput({
    name,
    value,
    localize: false,
    options: WALLS_BLOCK_CHOICES.map(v => ({
      value: v,
      label: game.i18n.localize(`${MODULE_ID}.wallRestriction.choices.${v || "none"}`)
    }))
  });
  input.disabled = !app.isEditable;

  const group = createFormGroup({
    label: game.i18n.localize(`${MODULE_ID}.wallRestriction.label`),
    hint: game.i18n.localize(`${MODULE_ID}.wallRestriction.hint`),
    input,
    localize: false
  });
  group.setAttribute(`data-${MODULE_ID}-field`, "");
  fieldset.append(group);
}

PATCHES.ApplicationV2 = {
  dnd5e: { HOOKS: { renderItemSheet5e: renderApplicationV2, renderActivitySheet: renderApplicationV2 } }
};
