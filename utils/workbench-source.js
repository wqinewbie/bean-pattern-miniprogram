// Match the exact virtual-file hosts already accepted by save-image.js.
// A normal HTTP(S) source (including tmp.example or tmp@host) is never local.
function isLocalImagePath(value) {
  return typeof value === 'string' && value.length > 0
    && (/^https?:\/\/(?:tmp|usr)\//i.test(value)
      || /^(?:wxfile:\/\/|\/|[a-z]:[\\/])/i.test(value));
}
module.exports = { isLocalImagePath };
