// root-portal uses window coordinates. Keep the scrollable list clear of the
// WeChat capsule, the fixed action and the home indicator even after a scroll.
function position(rect, windowInfo, menu, options) {
  const height = Number(windowInfo.windowHeight) || 667;
  const width = Number(windowInfo.windowWidth) || 375;
  const scale = width / 750;
  const gap = 10;
  const status = Number(windowInfo.statusBarHeight) || 20;
  const header = Math.max(status + 40, Number(menu && menu.bottom) || 0) + gap;
  const safeBottom = Math.max(0, (Number(windowInfo.screenHeight) || height)
    - (Number(windowInfo.safeArea?.bottom) || Number(windowInfo.screenHeight) || height));
  const chrome = Math.ceil(40 * scale) + 3;
  const footer = options.footerHeight || Math.ceil(130 * scale);
  const bottom = Math.max(header + chrome + 44, height - safeBottom - footer - gap);
  const max = Math.max(44, Math.min(bottom - header - chrome, Math.max(120, (options.maxHeight || 400) * scale)));
  if (!rect) return { left: 16, width: width - 32, top: header, maxHeight: max };
  const above = rect.top - gap - header - chrome;
  const below = bottom - rect.bottom - gap - chrome;
  const preferTop = options.placement === 'top' || (options.placement !== 'bottom' && below < 140);
  const preferred = preferTop ? above : below;
  const canFit = preferred >= Math.min(132, max);
  const up = canFit ? preferTop : above > below;
  const space = up ? above : below;
  const maxHeight = Math.floor(space >= 88 ? Math.min(max, space) : max);
  const y = up ? rect.top - gap - chrome - maxHeight : rect.bottom + gap;
  const top = Math.max(header, Math.min(y, bottom - chrome - maxHeight));
  return { left: rect.left, width: rect.width, top, maxHeight };
}
module.exports = position;
