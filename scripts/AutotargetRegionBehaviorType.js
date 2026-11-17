/* globals
canvas,

CONST,
foundry,
game,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { log } from "./util.js";

export const PATCHES = {};
PATCHES.AUTOTARGET = {};

/**
 * Apply a wall reflection effect to
 */
export class AutotargetRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType {
  static defineSchema() {
    return {};
  }

  /** @override */
  static events = {
    [CONST.REGION_EVENTS.TOKEN_ENTER]: this.#onTokenEnter,
    [CONST.REGION_EVENTS.TOKEN_EXIT]: this.#onTokenExit,
    [CONST.REGION_EVENTS.TOKEN_TURN_START]: this.#onTokenTurnStart,
  };

  /**
   * Can this region autotarget the given token?
   * @param {Token} token
   * @returns {boolean}
   */
  static _canAutotarget(token, regionD) {
    // If the region does not have an attached token, return.
    const attachedToken = regionD.attachment?.token?.object;
    if ( !attachedToken ) return false;

    // If the attached token is not currently controlled by the user, return.
    if ( !canvas.tokens.controlled.includes(attachedToken) ) return false;

    // If the attached token is the one entering, ignore.
    if ( token === attachedToken ) return false;

    return true;
  }

  /**
   * @type {RegionEvent} event
   *   - @prop {object} data        Data related to the event
   *     - @prop {Token} token       Token triggering the event
   *   - @prop {string} name        Name of the event type (e.g., "tokenEnter")
   *   - @prop {RegionDocument}     Region for the event
   *   - @prop {User} user          User that triggered the event
   */
  static async #onTokenEnter(event) {
    const data = event.data;
    const tokenD = data.token;
    const token = tokenD.object;
    log(`Token ${data.token.name} entering ${event.region.name}!`);
    if ( !(token && event.user === game.user) ) return; // Run for local user only.
    if ( !AutotargetRegionBehaviorType._canAutotarget(token, this.region) ) return;

    // Target the entering token.
    token.setTarget(true, { releaseOthers: false });

    // Update the targeting UI.
    token.renderFlags.set({refreshTarget: true});
  }

  static async #onTokenExit(event) {
    const data = event.data;
    const tokenD = data.token;
    const token = tokenD.object;
    log(`Token ${data.token.name} exiting ${event.region.name}!`);
    if ( !(token && event.user === game.user) ) return; // Run for local user only.
    if ( !AutotargetRegionBehaviorType._canAutotarget(token, this.region) ) return;

    // Target the exiting token.
    token.setTarget(false, { releaseOthers: false });

    // Update the targeting UI.
    token.renderFlags.set({refreshTarget: true});
  }

  static async #onTokenTurnStart(event) {
    const data = event.data;
    const tokenD = data.token;
    const token = tokenD.object;
    log(`Token ${data.token.name} starting round in ${event.region.name}!`);
    if ( !(token && event.user === game.user) ) return; // Run for local user only.
    if ( !AutotargetRegionBehaviorType._canAutotarget(token, this.region) ) return;

    // Target the exiting token.
    token.setTarget(true, { releaseOthers: false });

    // Update the targeting UI.
    token.renderFlags.set({refreshTarget: true});
  }

}

/**
 * A hook event that fires when a {@link foundry.canvas.placeables.PlaceableObject} is selected or
 * deselected. Substitute the PlaceableObject name in the hook event to
 * target a specific PlaceableObject type, for example "controlToken".
 *
 * If a token attached to a region is controlled/uncontrolled, update targeted tokens in that
 * region accordingly.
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

    // Found a region where this token is attached.
    // Now trigger targeting for any token in this region.
    for ( const regionTokenD of regionD.tokens ) {
      if ( regionTokenD === attachedTokenD ) continue;
      const regionToken = regionTokenD.object;
      if ( !regionToken ) continue;
      regionToken.setTarget(controlled, { releaseOthers: false }); // Target when controlled; untarget when not controlled.
      regionToken.renderFlags.set({ refreshTarget: true });
    }
  }
}

PATCHES.AUTOTARGET.HOOKS = { controlToken };

