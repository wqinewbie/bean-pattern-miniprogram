const { API_BASE_URL: API_BASE_URL_RAW, TOOLS_ONLY_RELEASE } = require('./config');
const storage = require('./storage');
const accountIdentity = require('./account-identity');
const API_BASE_URL = `${API_BASE_URL_RAW}/api`;

// Request/response bodies may contain sessions, image URLs and payment signatures.
// Do not log them in any build, including the preview/developer build.
const DEBUG_REQUEST = false;

const ERROR_CODES = {
  PROFILE_INCOMPLETE: 10010,
};

const ERROR_MESSAGES = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  PROFILE_INCOMPLETE: 'PROFILE_INCOMPLETE',
};

function serverError(body, fallback) {
  const error = new Error((body && body.message) || fallback || '请求失败');
  if (body && body.code !== undefined) error.code = body.code;
  if (body && body.data !== undefined) error.data = body.data;
  if (body && body.data && body.data.errorKey) error.errorKey = body.data.errorKey;
  return error;
}

function clearSessionCache() {
  storage.clearSession();
}

function openProfileGuardModal(message) {
  wx.showModal({
    title: '完善资料',
    content: message || '请先完善昵称和头像后再继续操作',
    confirmText: '去完善',
    success: (res) => {
      if (res.confirm) wx.navigateTo({ url: '/pages/edit-profile/edit-profile' });
    }
  });
}

function rejectProfileGuard(body, reject) {
  const code = body && body.code;
  if (code !== ERROR_CODES.PROFILE_INCOMPLETE) return false;
  openProfileGuardModal(body && body.message);
  reject(new Error(ERROR_MESSAGES.PROFILE_INCOMPLETE));
  return true;
}

function request(url, method, data, headers) {
  return new Promise((resolve, reject) => {
    const identitySnapshot = accountIdentity.capture();
    const route = String(url).split('?')[0];
    if (/^\/save-requests\//.test(route) || ['/box/drawing-update-v2', '/box/create-v1', '/box/trusted-create-v1', '/draft/create-v1', '/draft/trusted-create-v1'].includes(route)) {
      // Never replace a frozen pending identity with the currently logged-in one.
      const active = accountIdentity.current();
      const frozen = headers && headers['X-Account-Identity'];
      if (!active || !frozen || frozen !== active.accountIdentity) {
        const error = new Error(active && frozen ? 'ACCOUNT_IDENTITY_MISMATCH' : 'ACCOUNT_IDENTITY_REQUIRED');
        error.code = error.message; error.errorKey = error.message; reject(error); return;
      }
    }
    if (TOOLS_ONLY_RELEASE === true && ((String(method).toUpperCase() !== 'GET' && isNewAiRequest(url)) || /\/ai\/task\/[^/?]+\/reuse-upload(?:[?#]|$)/.test(url))) {
      reject(toolsOnlyError()); return;
    }
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    const fullUrl = `${API_BASE_URL}${url}`;

    if (DEBUG_REQUEST) {
      console.log('[REQ]', method, fullUrl, data || {});
      if (url === '/auth/login') {
        console.log('[LOGIN][API_BASE_URL]', API_BASE_URL_RAW);
      }
    }

    wx.request({
      url: fullUrl,
      method,
      data,
      timeout: 15000,
      header: {
        'Content-Type': 'application/json',
        'X-Session-Id': sessionId,
        ...(headers || {})
      },
      success: (res) => {
        if (!accountIdentity.matches(identitySnapshot)) {
          reject(new Error('SESSION_CHANGED')); return;
        }
        const body = res.data;

        if (DEBUG_REQUEST) {
          console.log('[RES]', method, fullUrl, res.statusCode, body);
        }

        if (res.statusCode === 401) {
          clearSessionCache();
          wx.showToast({ title: '登录已过期，请重新登录', icon: 'none', duration: 2000 });
          const error = serverError(body, ERROR_MESSAGES.UNAUTHORIZED);
          error.message = ERROR_MESSAGES.UNAUTHORIZED; error.statusCode = 401;
          reject(error);
          return;
        }

        if (res.statusCode === 403 && rejectProfileGuard(body, reject)) {
          return;
        }

        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (body && body.code !== undefined && body.code !== 0) {
            if (rejectProfileGuard(body, reject)) {
              return;
            }
            const error = serverError(body, '请求失败'); error.statusCode = res.statusCode;
            reject(error);
            return;
          }
          const result = body && body.data !== undefined ? body.data : body;
          if (method === 'GET' && String(url).split('?')[0] === '/user/profile') {
            try {
              accountIdentity.acceptProfile(result, sessionId);
              if (!accountIdentity.matches(identitySnapshot)) throw new Error('ACCOUNT_IDENTITY_MISMATCH');
            } catch (error) { reject(error); return; }
          }
          resolve(result);
          return;
        }

        const error = serverError(body, `HTTP ${res.statusCode}`);
        error.statusCode = res.statusCode;
        reject(error);
      },
      fail: (err) => {
        if (DEBUG_REQUEST) {
          console.error('[REQ_FAIL]', method, fullUrl, err);
        }
        reject(new Error(err.errMsg || '网络错误'));
      }
    });
  });
}

function appendQuery(url, params) {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return url;
  const query = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null)
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
    .join('&');
  if (!query) return url;
  return url + (url.indexOf('?') >= 0 ? '&' : '?') + query;
}

function get(url, data, headers) {
  return request(appendQuery(url, data), 'GET', undefined, headers);
}

function post(url, data, headers) {
  return request(url, 'POST', data, headers);
}

function put(url, data, headers) {
  return request(url, 'PUT', data, headers);
}

function del(url, headers) {
  return request(url, 'DELETE', undefined, headers);
}

// Call only after checking the captured identity: a late401 must not log out
// the replacement session. HTTP status remains authoritative even without JSON.
function uploadResponse(res, failureMessage, parseMessage) {
  if (res.statusCode === 401) {
    clearSessionCache();
    const error = new Error(ERROR_MESSAGES.UNAUTHORIZED);
    error.statusCode = 401;
    throw error;
  }
  let body, malformed = false;
  try { body = JSON.parse(res.data); }
  catch (_) { malformed = true; }
  if (!(res.statusCode >= 200 && res.statusCode < 300)) {
    const fallback = res.statusCode >= 500 ? '服务暂时不可用，请稍后重试' : failureMessage;
    // A success envelope on a failed HTTP response cannot supply success text.
    const error = serverError(body && body.code !== 0 ? body : null, fallback);
    error.statusCode = res.statusCode;
    throw error;
  }
  if (malformed) {
    const error = new Error(parseMessage);
    error.statusCode = res.statusCode;
    throw error;
  }
  if (!body || body.code !== 0) {
    const error = serverError(body, failureMessage);
    error.statusCode = res.statusCode;
    throw error;
  }
  return body.data;
}

function uploadImage(filePath, path = '/image/upload', formData = {}, options = {}) {
  return new Promise((resolve, reject) => {
    const identitySnapshot = accountIdentity.capture();
    if (TOOLS_ONLY_RELEASE === true && isNewAiRequest(path)) {
      reject(toolsOnlyError()); return;
    }
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    const fullUrl = `${API_BASE_URL}${path}`;

    const task = wx.uploadFile({
      url: fullUrl,
      filePath,
      name: 'file',
      formData,
      timeout: Math.min(60000, Math.max(1000, Number(options.timeout) || 30000)),
      header: { 'X-Session-Id': sessionId },
      success: (res) => {
        if (!accountIdentity.matches(identitySnapshot)) {
          reject(new Error('SESSION_CHANGED')); return;
        }
        try {
          resolve(uploadResponse(res, '上传失败', '解析上传结果失败'));
        } catch (e) {
          reject(e);
        }
      },
      fail: (err) => {
        reject(new Error(err.errMsg || '网络错误'));
      }
    });
    if (typeof options.onTask === 'function') options.onTask(task);
  });
}

function isNewAiRequest(url) {
  const route = String(url || '').split(/[?#]/)[0].replace(/\/+$/, '');
  return ['/ai/generate', '/ai/temp-beta/upload', '/ai/temp-beta/quote'].includes(route);
}
function toolsOnlyError() {
  const error = new Error('AI 生成尚未开放，请使用直接转图或空白画板。');
  error.code = 'TOOLS_ONLY_RELEASE';
  return error;
}

function postPatternExperiment(filePath, params) {
  return new Promise((resolve, reject) => {
    const identitySnapshot = accountIdentity.capture();
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    const fullUrl = `${API_BASE_URL}/pattern/experimental/process`;
    const formData = {};
    Object.keys(params || {}).forEach((key) => {
      if (params[key] !== undefined && params[key] !== null) {
        formData[key] = String(params[key]);
      }
    });

    wx.uploadFile({
      url: fullUrl,
      filePath,
      name: 'file',
      formData,
      timeout: 60000,
      header: { 'X-Session-Id': sessionId },
      success: (res) => {
        if (!accountIdentity.matches(identitySnapshot)) { reject(new Error('SESSION_CHANGED')); return; }
        try {
          resolve(uploadResponse(res, '实验图纸生成失败', '解析实验图纸结果失败'));
        } catch (e) {
          reject(e);
        }
      },
      fail: (err) => {
        reject(new Error(err.errMsg || '网络错误'));
      }
    });
  });
}

function forOwner(owner, isCurrent = () => true, onTask) {
  const identitySnapshot = accountIdentity.capture();
  const check = () => {
    if (owner !== storage.get(storage.KEYS.SESSION_ID, '') || !accountIdentity.matches(identitySnapshot) || !isCurrent()) throw new Error('OPERATION_CANCELLED');
  };
  const run = fn => { try { check(); return Promise.resolve(fn()).then(value => { check(); return value; }); } catch (err) { return Promise.reject(err); } };
  return {
    get: (...args) => run(() => get(...args)), post: (...args) => run(() => post(...args)),
    put: (...args) => run(() => put(...args)), delete: (...args) => run(() => del(...args)),
    uploadImage: (file, route, form, options) => run(() => uploadImage(file, route, form, { ...options, onTask })),
    postPatternExperiment: (...args) => run(() => postPatternExperiment(...args)),
  };
}

module.exports = { request, get, post, put, delete: del, uploadImage, postPatternExperiment, forOwner, ERROR_CODES, ERROR_MESSAGES };
