'use strict';

const fs = require('fs');
const { parseSettings, EDITABLE_REGIONS } = require('./g38HudSettings.cjs');

function createHudControls(file, runtime) {
  let settings;
  try {
    settings = parseSettings(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    settings = parseSettings();
  }
  runtime.apply(settings);

  function snapshot() {
    return parseSettings(settings);
  }

  function save(data) {
    const next = parseSettings(data);
    const pending = file + '.new';
    try {
      fs.writeFileSync(pending, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      try {
        fs.renameSync(pending, file);
      } catch (error) {
        fs.unlinkSync(pending);
        throw error;
      }
    } catch (error) {
      if (error.code === 'EEXIST') throw Error('Another settings update is in progress');
      throw error;
    }
    runtime.apply(next);
    settings = next;
    return snapshot();
  }

  return {
    snapshot,
    savePhone({region, roi, hudSize}) {
      if (!EDITABLE_REGIONS.includes(region)) throw Error('Unknown crop region');
      if (region === 'trip' && (roi !== undefined || hudSize === undefined)) throw Error('Trip only supports HUD size');
      const next = snapshot();
      const key = region.startsWith('lane') ? 'lane' : region;
      if (hudSize !== undefined) next.hudSizes[key]=hudSize;
      if (roi !== undefined) {
        if (region === 'junction') next.secondMap=roi;
        else next.manual[region]=roi;
      }
      return save(next);
    },
    toggle(name, value) {
      const next = snapshot();
      if (!Object.prototype.hasOwnProperty.call(next.show, name) || typeof value !== 'boolean') {
        throw new TypeError('Invalid display switch');
      }
      next.show[name] = value;
      return save(next);
    },
    toggleAutoLaunch() {
      return save(Object.assign(snapshot(), {autoLaunch:!settings.autoLaunch})).autoLaunch;
    },
    togglePauseInSport() {
      return save(Object.assign(snapshot(), {pauseInSport:!settings.pauseInSport}));
    },
    setPlacement(placement) {
      return save(Object.assign(snapshot(), { placement }));
    }
  };
}

module.exports = { createHudControls };
