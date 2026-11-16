/* globals

*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";


import { ModuleSettingsAbstract } from "./ModuleSettingsAbstract.js";

const KEYBINDINGS = {

};

export const SETTINGS = {
  CHANGELOG: "changelog",
};


export class Settings extends ModuleSettingsAbstract {
  /** @type {object} */
  static KEYS = SETTINGS;

  static registerAll() {
    const { KEYS, register, registerMenu, localize } = this;

  }

  static registerKeybindings() {

  }

}
