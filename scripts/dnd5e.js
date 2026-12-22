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

/** "" = none. */
const SHAPE_BEHAVIOR_CHOICES = ["", "reflect", "spread", "both"];
const SHAPE_BEHAVIOR_FIELD = "shapeBehavior";

/**
 * Selects added to the Area fieldset.
 * `i18n` is the lang key prefix; `fallback` is the value displayed when no flag is stored.
 */
const AREA_FIELDS = [
  { field: WALLS_BLOCK_FIELD, choices: WALLS_BLOCK_CHOICES, i18n: "wallRestriction", fallback: "move" }, // Default for dnd5e.
  { field: SHAPE_BEHAVIOR_FIELD, choices: SHAPE_BEHAVIOR_CHOICES, i18n: "shapeBehavior", fallback: "" },
];

// ----- NOTE: Setup ----- //

/**
 * Read the module flag from a document that may not have getFlag.
 * @param {Document} doc
 * @returns {*|undefined}
 */
function readFlag(doc, value) { return doc?.flags?.[MODULE_ID]?.[value]; }

// ----- NOTE: Reading the setting ----- //


/**
 * Setting chosen for an activity, falling back to the item's setting
 * when the activity does not override the item's target.
 * @param {Activity} activity
 * @param {string} field
 * @returns {string|undefined}  Undefined if nothing stored.
 */
function getActivitySetting(activity, field) {
  if ( !activity ) return undefined;

  // Activities only use their own Area when "override" is set on the target.
  return readFlag(activity.target?.override ? activity : activity.item, field);
}

/**
 * @param {string} type     Wall restriction option
 * @returns {object} The property for either an enabled or disabled wall restriction for the template.
 */
function restrictionData(type) { return type === "" ? { enabled: false } : { enabled: true, type }; }

/**
 * Region behavior creation data for the chosen mode.
 * @param {string} [mode]   "", "reflect", "spread", "both"
 * @returns {object[]}
 */
function behaviorData(mode) {
  const out = [];
  if ( mode === "reflect" || mode === "both" ) {
    out.push({ type: `${MODULE_ID}.reflect`, name: game.i18n.localize(`${MODULE_ID}.shapeBehavior.choices.reflect`) });
  }
  if ( mode === "spread" || mode === "both" ) {
    out.push({ type: `${MODULE_ID}.spread`, name: game.i18n.localize(`${MODULE_ID}.shapeBehavior.choices.spread`) });
  }
  return out;
}

// ----- NOTE: Applying setting on creation ---- //

/** @type {{ restriction: string|undefined, behaviors: object[] }|undefined} */
let pending;

/**
 * Hook dnd5e.preCreateMeasuredTemplate. Fires just before the player is prompted to place the template.
 * The preview region data has no link back to the activity, so record the settings here.
 */
function preCreateMeasuredTemplate(activity, config) {
  pending = {
    restriction: getActivitySetting(activity, WALLS_BLOCK_FIELD),
    behaviors: behaviorData(getActivitySetting(activity, SHAPE_BEHAVIOR_FIELD)),
  };
}

/**
 * Hook dnd5e.createMeasuredTemplate. Fires after placement, before the regions are created.
 */
function createMeasuredTemplate(activity, regionData) {
  const restriction = getActivitySetting(activity, WALLS_BLOCK_FIELD);
  const behaviors = behaviorData(getActivitySetting(activity, SHAPE_BEHAVIOR_FIELD));
  for ( const d of regionData ) {
    if ( restriction !== undefined ) foundry.utils.mergeObject(d, { restriction: restrictionData(restriction) });
    if ( behaviors.length ) d.behaviors = [...(d.behaviors ?? []), ...behaviors.map(b => ({ ...b }))];
  }
}

/**
 * Apply the restriction to the placement preview so the preview is clipped by walls too.
 * Similarly, ensure the preview uses the same reflected/spread behavior, if so chosen.
 */
function placeRegions(wrapped, dataArray, ...args) {
  const settings = pending;
  pending = undefined;
  if ( settings && Array.isArray(dataArray) ) {
    dataArray = dataArray.map(d => {
      const changes = {};
      if ( settings.restriction !== undefined ) {
        const restriction = restrictionData(settings.restriction);
        changes.restriction = restriction;

        // Restricted regions must be in exactly one level.
        const hasLevels = !!(d.levels?.length || d.levels?.size);
        if ( restriction.enabled && !hasLevels && canvas.level ) changes.levels = [canvas.level.id];
      }
      if ( settings.behaviors.length ) changes.behaviors = settings.behaviors.map(b => ({ ...b }));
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
  if ( !(activity || item) ) return;

  // Find the Area fieldset via the template type select, which is locale independent.
  const selector = activity
    ? '[name="target.template.type"]'
    : '[name="system.target.template.type"]';
  const fieldset = element.querySelector(selector)?.closest("fieldset");
  if (!fieldset || fieldset.querySelector(`[data-${MODULE_ID}-field]`)) return;

  const doc = activity ?? item;
  const { createSelectInput, createFormGroup } = foundry.applications.fields;
  for ( const { field, choices, i18n, fallback } of AREA_FIELDS ) {
    if ( fieldset.querySelector(`[data-${MODULE_ID}-field="${field}"]`) ) continue;

    const input = createSelectInput({
      name: `flags.${MODULE_ID}.${field}`,
      value: readFlag(doc, field) ?? fallback,
      localize: false,
      options: choices.map(v => ({
        value: v,
        label: game.i18n.localize(`${MODULE_ID}.${i18n}.choices.${v || "none"}`)
      })),
    });
    input.disabled = !app.isEditable;

    const group = createFormGroup({
      label: game.i18n.localize(`${MODULE_ID}.${i18n}.label`),
      hint: game.i18n.localize(`${MODULE_ID}.${i18n}.hint`),
      input,
      localize: false
    });
    group.setAttribute(`data-${MODULE_ID}-field`, "");
    fieldset.append(group);
  }
}

PATCHES.ApplicationV2 = {
  dnd5e: { HOOKS: { renderItemSheet5e: renderApplicationV2, renderActivitySheet: renderApplicationV2 } }
};
