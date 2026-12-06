'use strict';

const { PLACEMENT_LIMITS, DEFAULT_PLACEMENT } = require('./g38HudSettings.cjs');

const SWITCHES = [['lane', '车道引导'], ['service', '服务区'], ['eta', '到达时间']];
const HUD_ADJUSTMENTS = [
  ['hudLeft', '左移', 'x', -8], ['hudRight', '右移', 'x', 8],
  ['hudUp', '上移', 'y', -8], ['hudDown', '下移', 'y', 8],
  ['hudNarrower', '变窄', 'width', -3], ['hudWider', '变宽', 'width', 3],
  ['hudSmaller', '降低高度', 'height', -3], ['hudLarger', '增加高度', 'height', 3]
];

function createMenu(controls) {
  function rows() {
    const settings = controls.snapshot();
    const row = (id, label, action) => ({ id, label, action });
    if (controls.calibrating()) {
      const placement = settings.placement;
      return HUD_ADJUSTMENTS.map(([id, label, axis, delta]) => row(id, 'HUD ' + label +
        (axis === 'width' || axis === 'height' ? ' · ' + placement[axis] + '%' : ''), () => {
        const [min, max] = PLACEMENT_LIMITS[axis];
        const value = Math.min(max, Math.max(min, placement[axis] + delta));
        controls.applyPlacement(Object.assign({}, placement, { [axis]: value }));
      })).concat(row('hudReset', 'HUD 恢复默认位置和大小', () => controls.applyPlacement(DEFAULT_PLACEMENT)));
    }
    const output = [
      row('hudCalibrate', '校准 HUD 显示范围', () => controls.startCalibration())
    ];
    for (const [key, label] of SWITCHES) {
      output.push(row(key, label + (settings.show[key] ? ' · 开' : ' · 关'),
        () => controls.toggle(key, !controls.snapshot().show[key])));
    }
    return output;
  }

  return {
    rows: () => rows().map(({ id, label }) => ({ id, label })),
    press(id) {
      const item = rows().find(row => row.id === id);
      if (!item) throw new RangeError('Unknown menu action');
      item.action();
      return this.rows();
    }
  };
}

module.exports = { createMenu };
