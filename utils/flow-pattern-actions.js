const storage = require('./storage');
const request = require('./request');
const login = require('./login-trigger');
const { generatePatternName } = require('./name-helper');
const navigation = require('./flow-navigation');

const owner = () => storage.get(storage.KEYS.SESSION_ID, '');
function current(page, account) {
  return !!account && owner() === account && !page._patternDestroyed && !page._betaDestroyed
    && (page._patternOwner === undefined || require('./pattern-operation').current(page))
    && (!page._betaOwner || page._betaOwner === account);
}
function boxIdOf(value) { return value && (value.boxId || value.id || value.box && value.box.id); }

// This lock avoids duplicate UI work; the server source/version key is the
// authority for retries and concurrent requests from other pages or devices.
async function saveAndAct(page, intent, save, isCurrentVersion = () => true) {
  if (page._flowBusy) return;
  const account = owner();
  if (!account) {
    login.showLogin(() => {
      if (!page._patternDestroyed && !page._betaDestroyed) saveAndAct(page, intent, save, isCurrentVersion);
    });
    return;
  }
  if (!current(page, account) || !isCurrentVersion()) return;
  page._focusOpenAttempt = null;
  page._flowBusy = true;
  page.setData({ savingToBox: true, flowSaveError: '' });
  const valid = () => current(page, account);
  const api = request.forOwner(account, valid);
  const cachedBoxId = page.data.boxId ? String(page.data.boxId) : '';
  const sameCachedBox = () => !cachedBoxId || String(page.data.boxId || '') === cachedBoxId;
  try {
    let id = page.data.boxId;
    let drawingRevision = null;
    if (cachedBoxId) {
      // The user may have deleted this box elsewhere while the result page
      // retained its canvas. A cached id alone cannot confirm a saved result.
      const detail = await api.get('/box/detail/' + encodeURIComponent(cachedBoxId));
      if (!valid() || !isCurrentVersion() || !sameCachedBox()) return;
      if (!detail || String(detail.id || '') !== cachedBoxId) throw new Error('图纸保存状态尚未确认，请重试');
      const guard = require('./pattern-edit-guard');
      if (!page._savedBoxMatchesPreview && !guard.matchesSavedExperienceGrid(detail)) throw new Error(guard.SAVED_GRID_MISMATCH);
      drawingRevision = detail.drawingRevision;
      if (page._savedBoxMatchesPreview && !page._savedBoxMatchesPreview(detail)) {
        page.setData({ boxId: null, isSaved: false, canEnterFocusMode: false,
          flowSaveError: page.data.sourceType === 'HISTORY'
            ? '关联图纸的内容已变化。可以查看图纸箱版本，或继续编辑当前历史画稿。'
            : page.data.sourceType === 'BOX' ? '这张图纸已修改。可以保留当前画稿，或重新加载图纸箱里的版本。'
              : '关联图纸的内容已变化，当前草稿保留。请确认后保存当前版本。' });
        return;
      }
    }
    if (!id) {
      const explicitName = String(page.data.name || page.data.patternName || '').trim();
      if (!page._flowDefaultName) page._flowDefaultName = explicitName || generatePatternName();
      const result = await save(explicitName || page._flowDefaultName, api, !explicitName);
      if (!valid()) return;
      id = boxIdOf(result);
      drawingRevision = result.drawingRevision || result.committedDrawingRevision;
      if (!id) throw new Error('保存结果尚未确认，请重试');
      // The server saved the clicked snapshot. A later re-render may already
      // show another version; its box/name and subsequent actions must stay
      // independent of this successful but now stale reply.
      if (!isCurrentVersion() || result.protocolSnapshotMatches === false) {
        page.setData({ flowSaveError: '原图纸已保存到我的图纸。当前图纸已更新，请重新选择操作。' });
        return String(id);
      }
      const name = result.name || result.box && result.box.name || page._flowDefaultName;
      page.setData({ boxId: String(id), isSaved: true, canEnterFocusMode: true,
        name, patternName: name, patternNameInput: name, showNameModal: false, showNamingModal: false });
    }
    if (!valid() || !isCurrentVersion() || !sameCachedBox()) return;
    const visible = page._patternVisible !== false && page._betaVisible !== false;
    if (intent === 'focus' && visible) {
      const revision = drawingRevision != null && require('./save-protocol').decimal(drawingRevision, true) ? '&expectedDrawingRevision=' + drawingRevision : '';
      const attempt = page._focusOpenAttempt = {};
      const finish = (opened) => {
        if (page._focusOpenAttempt !== attempt) return;
        page._focusOpenAttempt = null;
        if (!opened && valid() && isCurrentVersion() && String(page.data.boxId) === String(id)
            && page._patternVisible !== false && page._betaVisible !== false) {
          page.setData({ flowSaveError: '图纸已保存，拼豆页面未能打开。请重试，也可从我的图纸进入。' });
        }
      };
      try {
        navigation.open('/pages/focus-mode/focus-mode?boxId=' + encodeURIComponent(id) + revision,
          { success: () => finish(true), fail: () => finish(false) });
      } catch (_) {
        finish(false);
      }
    }
    else if (intent === 'edit' && visible && typeof page.openSavedFlowEdit === 'function') await page.openSavedFlowEdit(String(id), api);
    else if (visible) wx.showToast({ title: '已保存到我的图纸', icon: 'success' });
    return String(id);
  } catch (error) {
    if (valid() && isCurrentVersion() && sameCachedBox()) {
      const message = String(error && error.message || '');
      if (cachedBoxId && ['图纸不存在', '无权访问'].includes(message)) {
        // This is a failed action, not permission to recreate the deleted box.
        // Keep the displayed grid/images; a later explicit save is a new intent.
        page.setData({ boxId: null, isSaved: false, canEnterFocusMode: false,
          flowSaveError: '原图纸已删除或不可访问，当前画布仍保留。请返回我的图纸确认后再保存。' });
        wx.showToast({ title: '原图纸已不可用', icon: 'none' });
        return;
      }
      const full = /容量|capacity|BOX_FULL|LIMIT_REACHED/i.test(message);
      const changed = /PATTERN_VERSION_CHANGED/.test(message);
      page.setData({ flowSaveError: full ? '图纸空间已满，可管理我的图纸后重试。当前图片仍可保存。'
        : changed ? '图纸版本已更新，请重新打开后开始拼豆。'
          : message && /保存|请求|来源|作品|备份/.test(message) ? message
          : '图纸尚未保存成功，请重试。当前图片仍可保存，无需重新生成。' });
      wx.showToast({ title: full ? '图纸空间已满' : '保存未完成，请重试', icon: 'none' });
    }
  } finally {
    page._flowBusy = false;
    if (valid()) page.setData({ savingToBox: false });
  }
}

function panelMethods(getImages, captureDocument = () => () => true) {
  return {
    onOpenSaveImages() {
      if (this._flowAlbumFlight || this.data.savingToAlbum) { this.setData({ showSaveImages: true, savingToAlbum: true }); return; }
      const canExportOriginal = !!(this.data.originalUrl || this.data.originalImageUrl
        || (this.data.privateOriginal && require('./original-image').savedSource(this.data)));
      this.setData({ showSaveImages: true, canExportOriginal, exportOriginal: false, exportEffect: true, exportCodes: true, exportError: '', albumSaveUnconfirmed: false });
    },
    onCloseSaveImages() { if ((!this._flowAlbumFlight && !this.data.savingToAlbum) || this.data.albumSaveUnconfirmed) this.setData({ showSaveImages: false }); },
    onToggleExportImage(e) {
      const key = { original: 'exportOriginal', effect: 'exportEffect', codes: 'exportCodes' }[e.currentTarget.dataset.kind];
      if (key === 'exportOriginal' && !this.data.canExportOriginal) return;
      if (key && !this._flowAlbumFlight && !this.data.savingToAlbum) this.setData({ [key]: !this.data[key] });
    },
    async onConfirmSaveImages() {
      if (this._flowAlbumFlight || this.data.savingToAlbum) return;
      const account = owner();
      if (!current(this, account)) return;
      // Keep locally rendered images independent of the expiring original URL.
      const selected = ['effect', 'codes', 'original'].filter((kind, i) => this.data[['exportEffect', 'exportCodes', 'exportOriginal'][i]]);
      if (!selected.length) { this.setData({ exportError: '请选择要保存的图片' }); return; }
      const sameDocument = captureDocument(this, selected);
      const aiGenerated = this.data.tempAiBeta === true || this.data.isExperiencePattern === true;
      const epoch = this._patternEpoch;
      // A document refresh may reset presentation flags while a native save is
      // still waiting. Keep this batch's lock independent of those flags.
      const flight = this._flowAlbumFlight = {};
      let nativeStarted = false, nativePending = false;
      const valid = () => this._flowAlbumFlight === flight && current(this, account)
        && (nativePending || (sameDocument() && (nativeStarted || (this._patternVisible !== false
          && this._betaVisible !== false && epoch === this._patternEpoch))));
      this.setData({ savingToAlbum: true, exportError: '', albumSaveUnconfirmed: false });
      let completed = 0;
      let nativeWaitTimer;
      const clearNativeWait = () => { if (nativeWaitTimer !== undefined) clearTimeout(nativeWaitTimer); nativeWaitTimer = undefined; };
      const beforeNative = () => {
        nativeStarted = true; nativePending = true;
        clearNativeWait();
        // A missing native callback is unknown, not a failure or permission denial.
        // Keep the in-flight lock and original batch; only allow leaving the panel.
        nativeWaitTimer = setTimeout(() => {
          if (this._flowAlbumFlight === flight && current(this, account)) this.setData({ albumSaveUnconfirmed: true,
            exportError: sameDocument() ? '尚未收到相册保存确认。图片仍保留，可以暂时返回并检查相册，请勿重复保存。'
              : '上一版图片尚未收到相册保存确认。请先检查相册，暂勿重复保存当前图纸。' });
        }, 30000);
      };
      try {
        const images = await getImages(this, selected);
        for (const kind of selected) {
          if (!valid()) throw new Error('OPERATION_CANCELLED');
          let url = images[kind];
          if (kind === 'original') {
            try {
              if (this.data.privateOriginal) url = await require('./original-image').forAlbum(this, url);
              if (!url) throw new Error('ORIGINAL_UNAVAILABLE');
            } catch (error) {
              if (error && error.message === 'ORIGINAL_SOURCE_CHANGED') throw error;
              throw new Error('ORIGINAL_UNAVAILABLE');
            }
          }
          if (!url) throw new Error('IMAGE_NOT_READY');
          await require('./save-image').saveImage(url, valid, beforeNative, aiGenerated && kind !== 'original');
          nativePending = false;
          clearNativeWait();
          completed++;
          if (!sameDocument()) throw new Error('ALBUM_DOCUMENT_CHANGED');
          if (current(this, account)) this.setData({ [{ original: 'exportOriginal', effect: 'exportEffect', codes: 'exportCodes' }[kind]]: false,
            albumSaveUnconfirmed: false, exportError: '' });
        }
        if (current(this, account)) {
          this.setData({ showSaveImages: false });
          wx.showToast({ title: '已保存 ' + completed + ' 张图片', icon: 'success' });
        }
      } catch (error) {
        if (current(this, account)) this.setData({ exportError: !sameDocument()
          ? (completed ? '已保存上一版的 ' + completed + ' 张图片。' : '') + '图纸已更新，请重新选择当前图片。'
          : error && error.message === 'ORIGINAL_SOURCE_CHANGED'
            ? (completed ? '已保存 ' + completed + ' 张。' : '') + '原图信息已变化，请重新打开图纸。'
          : error && error.message === 'ORIGINAL_UNAVAILABLE'
            ? (completed ? '已保存 ' + completed + ' 张。' : '') + '原图暂不可用，请稍后重试。'
          : error && error.message === 'AI_EXPORT_LABEL_FAILED'
            ? (completed ? '已保存 ' + completed + ' 张。' : '') + '其余图片未能写入 AI 标识，请重试。'
            : completed ? '已保存 ' + completed + ' 张，其余图片未保存。请检查相册权限后重试。'
            : '图片尚未保存，请检查图片是否就绪和相册权限后重试。' });
      } finally {
        clearNativeWait();
        if (this._flowAlbumFlight === flight) {
          this._flowAlbumFlight = null;
          if (current(this, account)) this.setData({ savingToAlbum: false, albumSaveUnconfirmed: false });
        }
      }
    },
    onToggleFlowDetails() { this.setData({ showFlowDetails: !this.data.showFlowDetails }); },
    onManageFlowPatterns() { navigation.open('/pages/my-patterns/my-patterns'); },
    onRenameFlowPattern() {
      const account = owner();
      if (!current(this, account) || !this.data.boxId) return;
      this._flowRenameContext = { owner: account, boxId: String(this.data.boxId) };
      this.setData({ showFlowRename: true, flowNameInput: this.data.name || this.data.patternName || '' });
    },
    onFlowNameInput(e) { this.setData({ flowNameInput: e.detail.value || '' }); },
    onCloseFlowRename() { this._flowRenameContext = null; this.setData({ showFlowRename: false }); },
    async onConfirmFlowRename() {
      const account = owner(), name = String(this.data.flowNameInput || '').trim(), boxId = this.data.boxId;
      if (!current(this, account) || this._flowRenaming) return;
      const context = this._flowRenameContext;
      // The modal authorizes renaming the box/owner it opened for. A refresh
      // before confirmation must not move that intent to a different drawing.
      if (!context || context.owner !== account || context.boxId !== String(boxId || '')) {
        this._flowRenameContext = null;
        this.setData({ showFlowRename: false });
        wx.showToast({ title: '图纸已切换，请重新打开改名', icon: 'none' });
        return;
      }
      if (!name) return;
      // A refreshed result can replace its saved box while this request is in
      // flight. The reply belongs to the box that was renamed, not its successor.
      const valid = () => current(this, account) && String(this.data.boxId || '') === String(boxId);
      this._flowRenaming = true;
      try {
        await request.forOwner(account, valid).put('/box/rename', { id: boxId, name });
        if (valid()) {
          const patch = { name, patternName: name };
          if (this._flowRenameContext === context) {
            this._flowRenameContext = null;
            patch.showFlowRename = false;
          }
          this.setData(patch);
        }
      } catch (_) { if (valid() && this._flowRenameContext === context) wx.showToast({ title: '改名失败，请重试', icon: 'none' }); }
      finally { this._flowRenaming = false; }
    }
  };
}

module.exports = { saveAndAct, panelMethods, boxIdOf, current };
