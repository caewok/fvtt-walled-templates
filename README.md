[![Version (latest)](https://img.shields.io/github/v/release/caewok/fvtt-walled-templates)](https://github.com/caewok/fvtt-walled-templates/releases/latest)
[![Foundry Version](https://img.shields.io/badge/dynamic/json.svg?url=https://github.com/caewok/fvtt-walled-templates/releases/latest/download/module.json&label=Foundry%20Version&query=$.compatibility.verified&colorB=blueviolet)](https://github.com/caewok/fvtt-walled-templates/releases/latest)
[![License](https://img.shields.io/github/license/caewok/fvtt-walled-templates)](LICENSE)

![Forge Installs](https://img.shields.io/badge/dynamic/json?label=Forge%20Installs&query=package.installs&suffix=%25&url=https://forge-vtt.com/api/bazaar/package/walledtemplates&colorB=4aa94a)
![Latest Release Download Count](https://img.shields.io/github/downloads/caewok/fvtt-walled-templates/latest/module.zip)
![All Downloads](https://img.shields.io/github/downloads/caewok/fvtt-walled-templates/total)

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/H2H3Y7IJW)

# Walled Templates

This module lets area effects interact with walls. In Foundry v14, areas are drawn as Scene Regions, and Walled Templates adds region behaviors that make a region's shapes reflect off walls, spread around corners, or automatically target tokens. For dnd5e, it also adds options to spells and activities so this happens when you cast.

## Summary of major version updates
- v14: Requires Foundry v14. Version numbers now follow Foundry. Reflect, spread, and autotarget are region behaviors. The MeasuredTemplate settings and configuration tabs are removed.
- v0.9: Foundry v13.
- v0.8: Foundry v12.

# Installation

Add this [Manifest URL](https://github.com/caewok/fvtt-walled-templates/releases/latest/download/module.json) in Foundry to install.

For Foundry v13 or earlier, use an older [release](https://github.com/caewok/fvtt-walled-templates/releases): 0.9.x for v13, 0.8.x for v12.

## Dependencies
- [libWrapper](https://github.com/ruipin/fvtt-lib-wrapper)

# Usage

## Region behaviors
A GM can add these to any region, in any game system, from the region's Behaviors tab.

| Behavior | Affects | Effect |
|---|---|---|
| Reflect Off Walls | Lines, cones | The shape bounces off walls. |
| Spread Around Walls | Circles, ellipses, rectangles, cones | The shape continues around wall corners using the remaining distance. |
| Autotarget Tokens | Tokens in the region | Targets tokens in the region. |

Reflect and spread use the region's wall restriction type. If the region has no restriction, they use movement-blocking walls. Holes and other shape types are not reflected or spread. A cone in a region with both behaviors shows the combined area.

## Autotarget
- **Target Type:** All, Ally, or Enemy. A token with the same disposition as the reference token is an ally; any other disposition, including neutral, is an enemy. The reference token is the attached token, otherwise the owner's token. With neither, all tokens are targeted.
- **Ignore Attached Token:** Do not target the token the region is attached to.

Targets are set for the user who cast the spell. For other regions, they are set for a player who owns the region, otherwise the active GM. Tokens are targeted on entering the region and at the start of their turn, and released on leaving.

## dnd5e
A **Walled Templates** section appears below **Area** on the spell's details tab and on each activity's targeting settings. An activity uses its own choices only if it overrides the item's target; otherwise it uses the item's.

| Option | Choices |
|---|---|
| Walls Block Area | No, or darkness-, light-, movement-, sight-, or sound-blocking walls |
| Spread/Reflect | None, Reflect, Spread, Both |
| Attach To | None, Caster, First target |
| Autotarget | On or off |

- Wall restriction applies to both the placement preview and the final region.
- An attached area moves with its token. If there is no suitable token on the scene, you place the area as usual. Stationary areas are not attached.
- Autotarget follows the spell's "affects" type: ally, enemy, or creature/any (all). Self, object, space, and willing do not autotarget.
- A GM must be logged in for reflect, spread, or autotarget to be added to a player's spell, because only GMs can create region behaviors.

# For developers
The classes used for wall sweeps, reflection, and spreading are available from `game.modules.get("walledtemplates").api`.

This repository uses a git submodule. Clone with `git clone --recurse-submodules`.
