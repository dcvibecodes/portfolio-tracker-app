'use strict';

const crypto = require('crypto');

const USERNAME_MAX = 50;
const PASSWORD_MIN = 8;
// bcrypt only uses the first 72 UTF-8 bytes; reject longer inputs instead of
// silently truncating so every character the user types actually matters.
const PASSWORD_MAX_BYTES = 72;

function normalizeUsername(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function validateUsername(value) {
  const username = normalizeUsername(value);
  if (!username) return { ok: false, error: 'Username is required.', username };
  if (username.length > USERNAME_MAX) {
    return { ok: false, error: `Username must be ${USERNAME_MAX} characters or fewer.`, username };
  }
  return { ok: true, error: '', username };
}

// Trimmed, case-insensitive comparison. Hashing first gives both sides the
// same buffer length, so timingSafeEqual is used without leaking the stored
// username's length through an early exit.
function usernameMatches(submitted, stored) {
  const digest = (value) => crypto
    .createHash('sha256')
    .update(normalizeUsername(value).toLowerCase(), 'utf8')
    .digest();
  return crypto.timingSafeEqual(digest(submitted), digest(String(stored || '')));
}

function validatePassword(value) {
  const password = typeof value === 'string' ? value : '';
  if (password.length < PASSWORD_MIN) {
    return { ok: false, error: `Password must be at least ${PASSWORD_MIN} characters`, password };
  }
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return { ok: false, error: `Password must be ${PASSWORD_MAX_BYTES} bytes or fewer`, password };
  }
  return { ok: true, error: '', password };
}

function passwordWithinBcryptLimit(value) {
  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= PASSWORD_MAX_BYTES;
}

function normalizeRecoveryCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

module.exports = {
  USERNAME_MAX,
  PASSWORD_MIN,
  PASSWORD_MAX_BYTES,
  normalizeUsername,
  validateUsername,
  usernameMatches,
  validatePassword,
  passwordWithinBcryptLimit,
  normalizeRecoveryCode,
};
