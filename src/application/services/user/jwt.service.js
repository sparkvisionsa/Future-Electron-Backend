const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'change-this-secret';

/**
 * Default app session TTL is 24 hours. Override with JWT_EXPIRES_IN and
 * REFRESH_TOKEN_EXPIRES_IN when a different deployment policy is required.
 */
const DEFAULT_TOKEN_EXPIRES_IN = '24h';

const resolveTtl = (value, fallback = DEFAULT_TOKEN_EXPIRES_IN) => {
  const ttl = value != null ? String(value).trim() : '';
  return ttl || fallback;
};

const JWT_EXPIRES_IN = resolveTtl(process.env.JWT_EXPIRES_IN);
const REFRESH_TOKEN_EXPIRES_IN = resolveTtl(
  process.env.REFRESH_TOKEN_EXPIRES_IN,
  JWT_EXPIRES_IN
);

function generateAccessToken(userPayload) {
  return jwt.sign(userPayload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

function generateRefreshToken(userPayload) {
  return jwt.sign(userPayload, JWT_SECRET, {
    expiresIn: REFRESH_TOKEN_EXPIRES_IN,
  });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

module.exports = {
  generateAccessToken,
  generateRefreshToken,
  verifyToken
};
