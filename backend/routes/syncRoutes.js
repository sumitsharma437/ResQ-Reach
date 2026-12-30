const express = require('express');
const syncController = require('../controllers/syncController');
const { authenticateToken, authorize } = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/', syncController.getSyncData);
router.post('/record', syncController.recordSync);
router.get('/stats', syncController.getSyncStats);
router.post('/force', authenticateToken, authorize(['Government', 'Relief_Staff']), syncController.forceSyncUpdate);

module.exports = router;
