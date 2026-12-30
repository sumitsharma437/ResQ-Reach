const jwt = require('jsonwebtoken');
const { isLocalTestRequest } = require('../services/localTestAccounts');

const User = require('../models/User');

// Verification is shared by the rate limiter and authorization only within one HTTP request.
const verifiedToken = Symbol('verifiedToken');
function verifySession(token, req) {
  if (req[verifiedToken]?.token === token) return req[verifiedToken].decoded;
  const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  if (req.method && !req.headers.upgrade) req[verifiedToken] = { token, decoded };
  return decoded;
}

const getDecodedUser = async (token, req) => {
  const decoded = verifySession(token, req);
  if (decoded.localTest && !isLocalTestRequest(req)) throw new Error('Local test session unavailable.');
  const userId = decoded.userId || decoded.id || decoded._id;
  if (!userId) {
    throw new Error('Token payload is missing user ID.');
  }
  if (decoded.role !== 'Public') {
    const account = await User.findOne({ _id: userId, role: decoded.role, isGuest: { $ne: true } })
      .select('operationalRegion').lean();
    if (!account) throw new Error('Staff account unavailable.');
    decoded.operationalRegion = account.operationalRegion;
  }
  return { ...decoded, _id: userId, permissions: decoded.permissions || {} };
};

const authenticateToken = async (req, res, next) => {
  const token = req.header('Authorization')?.replace('Bearer ', '');

  if (!token) {
    return res.status(401).json({ message: 'No token provided, authorization denied.' });
  }

  try {
    req.user = await getDecodedUser(token, req);
    next();
  } catch (err) {
    return res.status(401).json({ message: 'Invalid token, authorization denied.' });
  }
};

const optionalAuthenticateToken = async (req, res, next) => {
  const authorization = req.header('Authorization');
  if (!authorization) return next();

  const token = authorization.replace(/^Bearer\s+/i, '');
  if (!token || token === authorization) {
    return res.status(401).json({ message: 'Invalid authorization header.' });
  }

  try {
    req.user = await getDecodedUser(token, req);
    return next();
  } catch (err) {
    return res.status(401).json({ message: 'Invalid token, authorization denied.' });
  }
};

const authorize = (roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ message: 'Access denied.' });
  }
  next();
};

module.exports = authenticateToken;
module.exports.authenticateToken = authenticateToken;
module.exports.optionalAuthenticateToken = optionalAuthenticateToken;
module.exports.authorize = authorize;
module.exports.getDecodedUser = getDecodedUser;
module.exports.verifySession = verifySession;
