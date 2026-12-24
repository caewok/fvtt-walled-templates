/* globals
canvas,
document,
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

/** "" = none. Caster = the activity's usage token. Target = the first targeted token. */
const ATTACH_CHOICES = ["", "caster", "target"];
const ATTACH_FIELD = "attachTo";

/** Toggle: add the autotarget behavior to the template. */
const AUTOTARGET_FIELD = "autotarget";

/**
 * dnd5e "affects" target types (activity.target.affects.type) mapped to the autotarget behavior's target type.
 * Types not listed (self, object, space, willing) get no autotarget behavior.
 * Verify the keys with Object.keys(dnd5e.config.individualTargetTypes).
 */
const AUTOTARGET_TYPES = {
  ally: "ally",
  enemy: "enemy",
  creature: "all",
  creatureOrObject: "all",
  any: "all",
};

/**
 * Inputs added to the Area fieldset. `kind` is "select" (default) or "checkbox".
 * `i18n` is the lang key prefix; `fallback` is the value displayed when no flag is stored.
 */
const AREA_FIELDS = [
  { field: WALLS_BLOCK_FIELD, choices: WALLS_BLOCK_CHOICES, i18n: "wallRestriction", fallback: "move" }, // Default for dnd5e.
  { field: SHAPE_BEHAVIOR_FIELD, choices: SHAPE_BEHAVIOR_CHOICES, i18n: "shapeBehavior", fallback: "" },
  { field: ATTACH_FIELD, choices: ATTACH_CHOICES, i18n: "attachTo", fallback: "" },
  { field: AUTOTARGET_FIELD, kind: "checkbox", i18n: "autotarget", fallback: false },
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

/**
 * Autotarget behavior creation data for the activity, if requested and applicable to its "affects" target type.
 * @param {Activity} activity
 * @param {boolean} attachedToCaster    If the template is attached to the caster, the caster is ignored.
 * @returns {object|null}
 */
function autotargetData(activity, attachedToCaster) {
  if ( !getActivitySetting(activity, AUTOTARGET_FIELD) ) return null;
  const targetType = AUTOTARGET_TYPES[activity.target?.affects?.type];
  if ( !targetType ) return null;
  return {
    type: `${MODULE_ID}.autotarget`,
    name: game.i18n.localize(`${MODULE_ID}.autotarget.label`),
    system: { targetType, ignoreAttached: attachedToCaster },
  };
}

/**
 * Token to which the template should attach, if any.
 * @param {Activity} activity
 * @param {string} [mode]   "", "caster", "target"
 * @returns {TokenDocument|null}  Null if not requested or no suitable token; the template is then placed freely.
 */
function resolveAttachToken(activity, mode) {
  let token;
  if ( mode === "caster" ) token = activity.getUsageToken();
  else if ( mode === "target" ) token = [...game.user.targets][0]?.document;
  return (token && token.parent === canvas.scene) ? token : null;
}

/**
 * Anchor a shape being placed at a token, as Foundry does for a hovered token with the attachToToken option.
 * @param {BaseShapeData} shape
 * @param {TokenDocument} token
 */
function anchorShape(shape, token) {
  const source = token._source;
  if ( shape.type === "emanation" ) {
    shape.updateSource({ base: {
      x: source.x,
      y: source.y,
      width: source.width,
      height: source.height,
      shape: source.shape }
    });
  } else shape.move(token.getMovementOrigin(source));
}

/**
 * Add an onMove callback to the placement options that keeps the preview shape on the token.
 * Returning false from onMove replaces Foundry's default pointer-following movement.
 * @param {object} options    Options for placeRegions
 * @param {TokenDocument} token
 * @returns {object}
 */
function anchorOptions(options, token) {
  const prevOnMove = options.onMove;
  return {
    ...options,
    onMove: args => {
      if ( prevOnMove?.(args) === false ) return false;
      anchorShape(args.shape, token);
      return false;
    }
  };
}

// ----- NOTE: Applying setting on creation ---- //

/** @type {{ restriction: string|undefined, behaviors: object[] }|undefined} */
let pending;

/** @type {TokenDocument|null|undefined} Token chosen at the start of placement, for the final region data. */
let attachedToken;

/**
 * Hook dnd5e.preCreateMeasuredTemplate. Fires just before the player is prompted to place the template.
 * The preview region data has no link back to the activity, so record the settings here.
 */
function preCreateMeasuredTemplate(activity, config) {
  attachedToken = resolveAttachToken(activity, getActivitySetting(activity, ATTACH_FIELD));
  pending = {
    restriction: getActivitySetting(activity, WALLS_BLOCK_FIELD),
    behaviors: behaviorData(getActivitySetting(activity, SHAPE_BEHAVIOR_FIELD)),
    token: attachedToken,
  };
}

/**
 * Hook dnd5e.createMeasuredTemplate. Fires after placement, before the regions are created.
 */
function createMeasuredTemplate(activity, regionData) {
  const restriction = getActivitySetting(activity, WALLS_BLOCK_FIELD);
  const autotarget = autotargetData(activity, getActivitySetting(activity, ATTACH_FIELD) === "caster");

  // Only GMs can create regions that have behaviors, so players cannot include them in the creation data.
  // Instead, flag them and have the active GM add them after creation (see createRegion).
  const behaviors = [...behaviorData(getActivitySetting(activity, SHAPE_BEHAVIOR_FIELD)), autotarget]
    .filter(b => b);

  // Attach after placement: dnd5e reads attachment.token from the preview and assumes only emanations have one.
  // Stationary templates stay where placed.
  const token = attachedToken;
  attachedToken = undefined;
  const attach = token && !activity.target?.template?.stationary;

  for ( const d of regionData ) {
    if ( restriction !== undefined ) foundry.utils.mergeObject(d, { restriction: restrictionData(restriction) });
    d.flags ??= {};
    d.flags[MODULE_ID] = {
      ...d.flags[MODULE_ID],
      caster: game.user.id, // The user whose targets autotarget sets.
      ...(behaviors.length ? { templateBehaviors: foundry.utils.deepClone(behaviors) } : {}),
    };
    if ( attach ) {
      // A Region attached to a Token must be only in the Token's level and have the same hidden state.
      d.attachment = { ...d.attachment, token: token.id };
      d.levels = [token.level];
      d.hidden = token.hidden;
    }
  }
}

/**
 * Apply the restriction to the placement preview so the preview is clipped by walls too.
 * Similarly, ensure the preview uses the same reflected/spread behavior, if so chosen.
 */
function placeRegions(wrapped, dataArray, options = {}, ...args) {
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
    if ( settings.token ) options = anchorOptions(options, settings.token);
  }
  return wrapped(dataArray, options, ...args);
}

/**
 * Hook createRegion. Add the behaviors flagged on a newly created template.
 * Runs on the active GM's client only, because only GMs can create region behaviors.
 * @param {RegionDocument} region
 */
async function createRegion(region, _options, _userId) {
  if ( !game.user.isActiveGM ) return;
  const behaviors = region.getFlag(MODULE_ID, "templateBehaviors");
  if ( !behaviors?.length ) return;
  await region.createEmbeddedDocuments("RegionBehavior", behaviors);
  await region.unsetFlag(MODULE_ID, "templateBehaviors"); // So that a duplicated region does not add them twice.
}

PATCHES["foundry.canvas.layers.RegionLayer"] = { dnd5e: { WRAPS: { placeRegions } } };

PATCHES.Region = {
  dnd5e: { HOOKS:
    {
      "dnd5e.preCreateMeasuredTemplate": preCreateMeasuredTemplate,
      "dnd5e.createMeasuredTemplate": createMeasuredTemplate,
      createRegion,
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
  if ( !fieldset ) return;

  // Place the module's settings in their own fieldset immediately after the Area fieldset.
  let moduleFieldset = fieldset.parentElement.querySelector(`:scope > fieldset[data-${MODULE_ID}-fieldset]`);
  if ( !moduleFieldset ) {
    moduleFieldset = document.createElement("fieldset");
    moduleFieldset.setAttribute(`data-${MODULE_ID}-fieldset`, "");
    const legend = document.createElement("legend");
    legend.textContent = game.i18n.localize(`${MODULE_ID}.LegendTitle`);
    moduleFieldset.append(legend);
    fieldset.after(moduleFieldset);
  }

  const doc = activity ?? item;
  const { createSelectInput, createCheckboxInput, createFormGroup } = foundry.applications.fields;
  for ( const { field, kind = "select", choices, i18n, fallback } of AREA_FIELDS ) {
    if ( moduleFieldset.querySelector(`[data-${MODULE_ID}-field="${field}"]`) ) continue;

    const name = `flags.${MODULE_ID}.${field}`;
    const value = readFlag(doc, field) ?? fallback;
    const input = kind === "checkbox"
      ? createCheckboxInput({ name, value })
      : createSelectInput({
        name,
        value,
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
    group.setAttribute(`data-${MODULE_ID}-field`, field);
    moduleFieldset.append(group);
  }
}

PATCHES.ApplicationV2 = {
  dnd5e: { HOOKS: { renderItemSheet5e: renderApplicationV2, renderActivitySheet: renderApplicationV2 } }
};