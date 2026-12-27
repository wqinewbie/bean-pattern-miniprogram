const AI_EXPORT_LABEL = 'AI 生成';
const AI_LABEL_MIN_WIDTH = 128;

function aiLabelHeight(width, contentHeight) {
  return Math.max(36, Math.ceil(Math.min(width, contentHeight) * 0.14));
}

function drawAiExportLabel(ctx, width, height, labelHeight) {
  const fontSize = Math.max(19, Math.ceil(Math.min(width, height) * 0.09));
  const top = height - labelHeight;
  if (typeof ctx.setFillStyle === 'function') {
    ctx.setFillStyle('#f6f1eb');
    ctx.fillRect(0, top, width, labelHeight);
    ctx.setFillStyle('#211b18');
    if (typeof ctx.setFont === 'function') ctx.setFont(fontSize, 700);
    else ctx.setFontSize(fontSize);
    ctx.setTextAlign('center');
    ctx.setTextBaseline('middle');
  } else {
    ctx.fillStyle = '#f6f1eb';
    ctx.fillRect(0, top, width, labelHeight);
    ctx.fillStyle = '#211b18';
    ctx.font = `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
  }
  ctx.fillText(AI_EXPORT_LABEL, width / 2, top + labelHeight / 2, width - 12);
}

module.exports = { AI_LABEL_MIN_WIDTH, aiLabelHeight, drawAiExportLabel };
