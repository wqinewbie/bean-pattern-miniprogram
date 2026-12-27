const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function fixture() {
  let definition;
  const store = { sessionId: 'owner-a' };
  const reads = [], posts = [], uploads = [];
  const request = { forOwner(owner, current) { return { get(url) {
    assert.equal(url, '/user/profile');
    return new Promise((resolve, reject) => reads.push({ owner, current, resolve, reject }));
  }, async post(url, data) { posts.push({ url, data }); },
    async uploadImage(file) { uploads.push(file); return { imageUrl: 'https://images.invalid/saved.png' }; }
  }; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/edit-profile/edit-profile.js'), 'utf8'), {
    Page(value) { definition = value; }, Promise, clearTimeout, setTimeout() {},
    wx: { hideLoading() {}, showToast() {} },
    require(name) {
      if (name.endsWith('/request')) return request;
      if (name.endsWith('/storage')) return { KEYS: { SESSION_ID: 'sessionId', NICK_NAME: 'nickName', AVATAR_URL: 'avatarUrl', PHONE: 'phone' }, get: (key, fallback) => store[key] ?? fallback, set(key,value) { store[key] = value; } };
      if (name.endsWith('/profile-guard')) return { requireLogin: () => true, cacheProfile(profile) { Object.assign(store, profile); } };
      throw Error(name);
    }
  });
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)), _profileAlive: true, _profileVisible: true, _profileEpoch: 0, _profileOwner: 'owner-a', setData(value) { Object.assign(this.data, value); } };
  return { page, store, reads, posts, uploads };
}

test('login with no cached profile reports failed read and retry restores server fields', async () => {
  const { page, reads } = fixture();
  const failed = page.onLoginSuccess();
  assert.equal(page.data.profileLoading, true);
  page.onNickNameInput({ detail: { value: 'must not edit while unread' } });
  assert.equal(page.data.nickName, '');
  reads[0].reject(Error('offline')); await failed;
  assert.ok(page.data.profileError); assert.equal(page.data.profileLoading, false);
  const retry = page.onLoginSuccess();
  reads[1].resolve({ nickName: 'Synthetic account', avatarUrl: '', phone: '' }); await retry;
  assert.equal(page.data.nickName, 'Synthetic account');
  assert.equal(page.data.initialNickName, 'Synthetic account');
  assert.equal(page.data.isEditing, false);
  assert.equal(page.data.profileError, ''); assert.equal(page.data.profileLoading, false);
});

test('a profile response after owner switch cannot populate the new owner cache or form', async () => {
  const { page, store, reads } = fixture();
  const old = page.onLoginSuccess(); store.sessionId = 'owner-b';
  page.onShow();
  assert.equal(reads[0].current(), false);
  reads[0].resolve({ nickName: 'Old owner private name', avatarUrl: '', phone: '' }); await old;
  assert.equal(page.data.nickName, ''); assert.equal(store.nickName, undefined);
});

test('leaving cancels the old read and returning performs one fresh read', async () => {
  const { page, reads, store } = fixture();
  const old = page.onLoginSuccess(); page.onHide();
  reads[0].resolve({ nickName: 'Stale hidden response', avatarUrl: '', phone: '' }); await old;
  assert.equal(store.nickName, undefined); assert.equal(page.data.profileLoading, false);
  page.onShow(); assert.equal(reads.length, 2);
  const duplicate = page.loadFreshProfile(); await duplicate; assert.equal(reads.length, 2);
  reads[1].resolve({ nickName: 'Fresh visible response', avatarUrl: '', phone: '' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.nickName, 'Fresh visible response'); assert.equal(page.data.profileLoading, false);
});

test('a nickname-only update preserves the saved avatar without a file upload; a new selection uploads once', async () => {
  const { page, reads, posts, uploads } = fixture();
  const loading = page.onLoginSuccess();
  const saved = 'https://127.0.0.1:18773/launch-synthetic/avatar.png';
  reads[0].resolve({ nickName: 'owner', avatarUrl: saved, phone: 'synthetic' });
  await loading;
  page.onNickNameInput({ detail: { value: 'new name' } });
  await page.onSubmit();
  assert.equal(uploads.length, 0);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, '/user/update');
  assert.deepEqual({...posts[0].data}, { nickName: 'new name', avatarUrl: saved });
  page.onChooseAvatar({ detail: { avatarUrl: 'wxfile://new.png' } });
  await page.onSubmit();
  assert.deepEqual(uploads, ['wxfile://new.png']);
  assert.equal(posts[1].data.avatarUrl, 'https://images.invalid/saved.png');
});
