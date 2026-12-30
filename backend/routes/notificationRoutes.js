const express = require('express');
const { 
  getNotifications, 
  createNotification, 
  markAsRead,
  retractGovernmentAlert,
  getUrgentAlerts 
} = require('../controllers/notificationController');
const { authenticateToken, authorize } = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/', authenticateToken, getNotifications);
router.get('/urgent', authenticateToken, getUrgentAlerts);
router.post('/', authenticateToken, authorize(['Government', 'Relief_Staff']), createNotification);
router.put('/:id/read', authenticateToken, markAsRead);
router.patch('/:id/retract', authenticateToken, authorize(['Government']), retractGovernmentAlert);

module.exports = router;
