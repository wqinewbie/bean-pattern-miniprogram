// Saves only a URL selected from the page's reauthorized task/result data.
// Native permission UI may hide the page; ownership must still match throughout.
function saveImage(url, current, beforeNative = () => {}, aiGenerated = false) {
  const check = () => { if (!current()) throw new Error('OPERATION_CANCELLED'); };
  const invoke = (method, args, timeout = 15000) => new Promise((resolve, reject) => {
    let task, timer, settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const fail = () => finish(new Error('保存失败，请检查相册权限后重试'));
    if (timeout > 0) timer = setTimeout(() => {
      if (settled) return;
      finish(new Error('保存超时，请重试'));
      try { if (task && typeof task.abort === 'function') task.abort(); } catch (_) {}
    }, timeout);
    try { task = wx[method]({ ...args, success: value => finish(null, value), fail }); }
    catch (_) { fail(); }
  });
  return Promise.resolve().then(async () => {
    check(); if (!url || typeof url !== 'string') throw new Error('暂无可保存图片');
    let filePath = url;
    const virtualFile = /^https?:\/\/(?:tmp|usr)\//i.test(url);
    if (/^https:\/\//i.test(url) && !virtualFile) {
      const file = await invoke('downloadFile', { url, timeout: 15000 }); check();
      if (file.statusCode !== 200 || !file.tempFilePath) throw new Error('图片下载失败，请重试');
      filePath = file.tempFilePath;
    } else if (!virtualFile && !/^(wxfile:\/\/|\/|[a-z]:[\\/])/i.test(url)) {
      throw new Error('图片地址无效');
    }
    // Permission and native save dialogs wait for the user's actual decision.
    const marked = aiGenerated ? await require('./ai-export-png').markedExport(wx, filePath, check) : null;
    try {
      check();
      beforeNative();
      await invoke('saveImageToPhotosAlbum', { filePath: marked ? marked.filePath : filePath }, null);
      check();
    } finally {
      if (marked) marked.cleanup();
    }
  });
}
module.exports = { saveImage };
