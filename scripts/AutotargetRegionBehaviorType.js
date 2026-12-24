/* globals
canvas,
CONST,
foundry,
game,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { MODULE_ID } from "./const.js";
import { log } from "./util.js";

export const PATCHES = {};
PATCHES.AUTOTARGET = {};

/**
 * Target the tokens in a region, for the user who owns the region.
 * Targets are set when a token enters the region (including tokens already in it when the behavior is created),
 * released when it exits, and set again at the start of its turn in the region.
 */
export class AutotargetRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType {
  static defineSchema() {
    const { StringField, BooleanField } = foundry.data.fields;
    return {
      targetType: new StringField({
        required: true,
        blank: false,
        initial: "all",
        choices: {
          all: `${MODULE_ID}.autotarget.targetType.choices.all`,
          ally: `${MODULE_ID}.autotarget.targetType.choices.ally`,
          enemy: `${MODULE_ID}.autotarget.targetType.choices.enemy`,
        },
        label: `${MODULE_ID}.autotarget.targetType.label`,
        hint: `${MODULE_ID}.autotarget.targetType.hint`,
      }),
      ignoreAttached: new BooleanField({
        initial: true,
        label: `${MODULE_ID}.autotarget.ignoreAttached.label`,
        hint: `${MODULE_ID}.autotarget.ignoreAttached.hint`,
      }),
    };
  }

  /** @override */
  static events = {
    [CONST.REGION_EVENTS.TOKEN_ENTER]: this.#onTokenEnter,
    [CONST.REGION_EVENTS.TOKEN_EXIT]: this.#onTokenExit,
    [CONST.REGION_EVENTS.TOKEN_TURN_START]: this.#onTokenTurnStart,
  };

  // ----- NOTE: Who targets and who is targeted ----- //

  /**
   * The user whose targets this region sets.
   * In order: the user who cast the template (flag set by the dnd5e patch), a non-GM user with owner permission
   * for the region (active users first), the active GM.
   * @param {RegionDocument} region
   * @returns {User|null}
   */
  static regionOwner(region) {
    const caster = game.users.get(region.getFlag(MODULE_ID, "caster"));
    if ( caster ) return caster;
    const owners = game.users.filter(u => !u.isGM && region.testUserPermission(u, "OWNER"));
    return owners.find(u => u.active) ?? owners[0] ?? game.users.activeGM ?? null;
  }

  /**
   * The token against which ally/enemy is determined.
   * In order: the token attached to the region, the owner's token in the scene, otherwise none.
   * @param {RegionDocument} region
   * @param {User|null} owner
   * @returns {TokenDocument|null}
   */
  static referenceToken(region, owner) {
    const attached = region.attachment?.token;
    if ( attached ) return attached;
    if ( !owner ) return null;

    // The user's character, if it has a token in the scene.
    const tokens = region.parent?.tokens;
    if ( !tokens ) return null;
    const characterId = owner.character?.id;
    if ( characterId ) {
      const token = tokens.find(t => t.actorId === characterId);
      if ( token ) return token;
    }

    // Otherwise, a token the user owns. GMs own everything, so skip them.
    if ( owner.isGM ) return null;
    return tokens.find(t => t.actor?.testUserPermission(owner, "OWNER")) ?? null;
  }

  /**
   * Is the current user the one whose targets this region sets?
   * @returns {boolean}
   */
  _isTargetingUser() {
    return game.user === this.constructor.regionOwner(this.region);
  }

  /**
   * Should this behavior target the given token?
   * @param {TokenDocument} tokenD
   * @returns {boolean}
   */
  _shouldTarget(tokenD) {
    const region = this.region;
    const attached = region.attachment?.token;
    if ( this.ignoreAttached && attached && (attached.id === tokenD.id) ) return false;
    if ( this.targetType === "all" ) return true;

    // Ally/enemy are relative to the reference token. Without one, fall back to all.
    const reference = this.constructor.referenceToken(region, this.constructor.regionOwner(region));
    if ( !reference ) return true;

    // Same disposition is an ally. Any other disposition (including neutral) is an enemy.
    const sameSide = tokenD.disposition === reference.disposition;
    return this.targetType === "ally" ? sameSide : !sameSide;
  }

  /**
   * Set or release the target on a token for the current user, if this behavior applies.
   * @param {AutotargetRegionBehaviorType} behavior
   * @param {RegionEvent} event
   * @param {boolean} targeted
   */
  static #update(behavior, event, targeted) {
    const tokenD = event.data.token;
    const token = tokenD?.object;
    log(`Token ${tokenD?.name} ${targeted ? "in" : "out of"} ${event.region.name}.`);
    if ( !token ) return;
    if ( !behavior._isTargetingUser() || !behavior._shouldTarget(tokenD) ) return;

    token.setTarget(targeted, { releaseOthers: false });
    token.renderFlags.set({ refreshTarget: true });
  }

  // ----- NOTE: Region events ----- //

  /**
   * @type {RegionEvent} event
   *   - @prop {object} data        Data related to the event
   *     - @prop {Token} token       Token triggering the event
   *   - @prop {string} name        Name of the event type (e.g., "tokenEnter")
   *   - @prop {RegionDocument}     Region for the event
   *   - @prop {User} user          User that triggered the event
   */
  static async #onTokenEnter(event) { AutotargetRegionBehaviorType.#update(this, event, true); }

  static async #onTokenExit(event) { AutotargetRegionBehaviorType.#update(this, event, false); }

  static async #onTokenTurnStart(event) { AutotargetRegionBehaviorType.#update(this, event, true); }
}

/**
 * A hook event that fires when a {@link foundry.canvas.placeables.PlaceableObject} is selected or
 * deselected. Substitute the PlaceableObject name in the hook event to
 * target a specific PlaceableObject type, for example "controlToken".
 *
 * If a token attached to a region with an autotarget behavior is controlled/uncontrolled,
 * update targeted tokens in that region accordingly.
 *
 * @event
 * @category PlaceableObject
 * @param {PlaceableObject} object The object instance which is selected/deselected.
 * @param {boolean} controlled     Whether the PlaceableObject is selected or not.
 */
function controlToken(token, controlled) {
  // The controlled token may or may not be in its attached region. (Rare, but possible.)
  // Thus, search all regions for the attached token.
  for ( const region of canvas.regions.placeables ) {
    const regionD = region.document;
    const attachedTokenD = regionD.attachment?.token;
    if ( !attachedTokenD || attachedTokenD !== token.document ) continue;

    for ( const behavior of regionD.behaviors ) {
      if ( behavior.type !== `${MODULE_ID}.autotarget` || behavior.disabled ) continue;
      if ( !behavior.system._isTargetingUser() ) continue;

      // Found a region where this token is attached.
      // Now trigger targeting for any token in this region.
      for ( const regionTokenD of regionD.tokens ) {
        if ( !behavior.system._shouldTarget(regionTokenD) ) continue;
        const regionToken = regionTokenD.object;
        if ( !regionToken ) continue;
        regionToken.setTarget(controlled, { releaseOthers: false }); // Target when controlled; untarget when not.
        regionToken.renderFlags.set({ refreshTarget: true });
      }
    }
  }
}

PATCHES.AUTOTARGET.HOOKS = { controlToken };
