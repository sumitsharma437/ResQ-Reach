const errorHandler = (err, req, res, next) => {
  if (!err.statusCode && !['ValidationError', 'VersionError', 'MongoServerError', 'RangeError', 'TypeError'].includes(err.name)) {
    console.error('Request failed', err.name, err.code || '');
  }
  if (err.code === 11000 && err.keyPattern?.assignmentSlot) {
    return res.status(409).json({ success: false, error: 'This team already has an active assignment.' });
  }

  if (err.name === 'VersionError') {
    return res.status(409).json({ success: false, error: 'This record changed. Refresh and retry.' });
  }

  if (err.statusCode || err instanceof RangeError || err instanceof TypeError) {
    const status = err.statusCode || 400;
    return res.status(status).json({
      success: false,
      error: err.publicMessage || (status >= 500 ? 'A map data provider is currently unavailable' : err.message),
    });
  }

  if (err.name === 'MongooseError' && /buffering timed out/i.test(err.message)) {
    return res.status(503).json({
      success: false,
      error: 'Database is unavailable; camp data could not be loaded',
    });
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    const errors = Object.values(err.errors).map(e => e.message);
    return res.status(400).json({
      error: 'Validation Error',
      details: errors
    });
  }

  // Mongoose duplicate key error
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue)[0];
    return res.status(400).json({
      error: `${field} already exists`
    });
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      error: 'Invalid token'
    });
  }

  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      error: 'Token expired'
    });
  }

  // Default error
  res.status(500).json({
    error: 'Internal server error',
    offlineMode: true,
    message: 'Check your cached data for offline access'
  });
};

module.exports = errorHandler;
