const mongoose = require('mongoose');
const logger = require('../utils/logger');
const config = require('./env');

mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
mongoose.connection.on('error', (error) => {
  logger.error('MongoDB connection error:', error.name, error.code || '');
});

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(config.mongoUri, {
      serverSelectionTimeoutMS: 5000,
    });

    return conn;
  } catch (error) {
    logger.error('Database connection failed:', error.name, error.code || '');
    throw error;
  }
};

module.exports = connectDB;
