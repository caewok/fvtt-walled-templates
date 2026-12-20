/* globals
CONFIG,
foundry,
game,
Hooks
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

/* Benchmark template construction
api = game.modules.get("walledtemplates").api
WalledTemplate = api.WalledTemplateClasses.WalledTemplate
fn = function(t) {
  wt = WalledTemplate.fromMeasuredTemplate(t)
  return wt.computeSweep();
}
let [t] = canvas.templates.placeables;
await foundry.utils.benchmark(fn, 1e04, t)
*/

// Basics
import { log } from "./util.js";
import { Settings } from "./settings.js";
import { MODULE_ID, TEMPLATES, FA_ICONS } from "./const.js";

// Patches
import { initializePatching, PATCHER } from "./patching.js";

// Regions
import { AutotargetRegionBehaviorType } from "./AutotargetRegionBehaviorType.js";
import { ReflectRegionBehaviorType } from "./ReflectRegionBehaviorType.js";
import { SpreadRegionBehaviorType } from "./SpreadRegionBehaviorType.js";

// Reflection and spreading geometry.
import { WalledShapeGeometry } from "./WalledShapeGeometry.js";
import { SpreadCircleGeometry, SpreadEllipseGeometry, SpreadConeGeometry, SpreadRectangleGeometry } from "./SpreadShapeGeometry.js";
import { ReflectConeGeometry, ReflectLineGeometry } from "./ReflectShapeGeometry.js";

// API
import { ClockwiseSweepShape } from "./ClockwiseSweepShape.js";
import { LightWallSweep } from "./ClockwiseSweepLightWall.js";
import { WalledTemplateShape } from "./template_shapes/WalledTemplateShape.js";
import { WalledTemplateCircle } from "./template_shapes/WalledTemplateCircle.js";
import { WalledTemplateRectangle } from "./template_shapes/WalledTemplateRectangle.js";
import { WalledTemplateCone } from "./template_shapes/WalledTemplateCone.js";
import { WalledTemplateRay } from "./template_shapes/WalledTemplateRay.js";
import { WalledTemplateRoundedCone } from "./template_shapes/WalledTemplateRoundedCone.js";
import { WalledTemplateSquare } from "./template_shapes/WalledTemplateSquare.js";
import { WalledTemplateRotatedSquare } from "./template_shapes/WalledTemplateRotatedSquare.js";
import { WalledTemplateRoundedRectangle } from "./template_shapes/WalledTemplateRoundedRectangle.js";

// Self-executing scripts for hooks
import "./changelog.js";

// Load the geometry library.
import "./geometry/registration.js";

// Note: Basic system hooks

/**
 * Tell DevMode that we want a flag for debugging this module.
 * https://github.com/League-of-Foundry-Developers/foundryvtt-devMode
 */
Hooks.once("devModeReady", ({ registerPackageDebugFlag }) => {
  registerPackageDebugFlag(MODULE_ID);
});

Hooks.once("init", function() {
  log("Initializing...");

  initializePatching();
  initializeConfig();
  initializeAPI();

  Settings.registerAll();
  Settings.registerKeybindings();

  initializeRegionBehaviors();


  // Tell modules that the module is set up
  Hooks.callAll(`${MODULE_ID}Ready`);

  // Must go later
  const promises = [];
  for ( const template of Object.values(TEMPLATES) ) {
    promises.push(foundry.applications.handlebars.getTemplate(template)); // Async
  }
  Promise.allSettled(promises);
});

function initializeAPI() {
  game.modules.get(MODULE_ID).api = {
    ClockwiseSweepShape,
    LightWallSweep,
    WalledTemplateShape,
    WalledTemplateCircle,
    WalledTemplateRectangle,
    WalledTemplateCone,
    WalledTemplateRay,
    WalledTemplateRoundedCone,
    WalledTemplateSquare,
    WalledTemplateRotatedSquare,
    WalledTemplateRoundedRectangle,

    WalledShapeGeometry,
    ReflectConeGeometry, ReflectLineGeometry,
    SpreadCircleGeometry, SpreadEllipseGeometry, SpreadConeGeometry, SpreadRectangleGeometry,

    PATCHER,

    Settings
  };
}

function initializeRegionBehaviors() {
  Object.assign(CONFIG.RegionBehavior.dataModels, {
    [`${MODULE_ID}.autotarget`]: AutotargetRegionBehaviorType,
    [`${MODULE_ID}.reflect`]: ReflectRegionBehaviorType,
    [`${MODULE_ID}.spread`]: SpreadRegionBehaviorType,
  });

  CONFIG.RegionBehavior.typeIcons[`${MODULE_ID}.autotarget`] = FA_ICONS.BULLSEYE;
  CONFIG.RegionBehavior.typeIcons[`${MODULE_ID}.reflect`] = FA_ICONS.BULLSEYE;
  CONFIG.RegionBehavior.typeIcons[`${MODULE_ID}.spread`] = FA_ICONS.BULLSEYE;

  CONFIG.RegionBehavior.typeHints[`${MODULE_ID}.autotarget`] = `${MODULE_ID}.RegionBehavior.autotarget.hint`;
  CONFIG.RegionBehavior.typeHints[`${MODULE_ID}.reflect`] = `${MODULE_ID}.RegionBehavior.reflect.hint`;
  CONFIG.RegionBehavior.typeHints[`${MODULE_ID}.spread`] = `${MODULE_ID}.RegionBehavior.spread.hint`;
}

function initializeConfig() {
  // Set CONFIGS used by this module.
  CONFIG[MODULE_ID] = {
    /**
     * Enable debug logging.
     */
    debug: false,

    debugPolygons: false,

    /**
     * Number of recursions for each template type when using spread or reflect.
     * (circle|rect: spread; ray|cone: reflect)
     * @type { object: number }
     */
    recursions: {
      circle: 4,
      rect: 4,
      ray: 8,
      cone: 4
    },

    /**
     * Pixels away from the corner to place child templates when spreading.
     * (Placing directly on the corner will cause the LOS sweep to fail to round the corner.)
     * @type {number}
     */
    cornerSpacer: 10,

    /**
     * For autotarget, do not target tokens with these statuses.
     * Use the id of the status in the set.
     */
    autotargetStatusesToIgnore: new Set(["dead"]),

    /**
     * Which version of Clipper to use.
     * @type{CONFIG.GeometryLib.ClipperPaths|CONFIG.GeometryLib.Clipper2Paths}
     */
    ClipperPaths: CONFIG.GeometryLib.CONFIG.ClipperPaths,
  };
}

