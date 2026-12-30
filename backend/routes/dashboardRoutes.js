const express = require('express');
const mongoose = require('mongoose');
const ReliefCamp = require('../models/ReliefCamp');
const ReliefCenter = require('../models/ReliefCenter');
const { authenticateToken, authorize, optionalAuthenticateToken } = require('../middleware/authMiddleware');
const { dashboardCenter, getCenterFilters, listDashboardCenters } = require('../services/dashboardCenters');

const router = express.Router();
const staffOnly = authorize(['Government', 'Relief_Staff']);

router.get('/centers', optionalAuthenticateToken, async (req, res, next) => {
  try {
    res.json(await listDashboardCenters(req.user));
  } catch (error) {
    next(error);
  }
});

router.get('/centers/:id', optionalAuthenticateToken, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return next();
  try {
    const filters = await getCenterFilters(req.user);
    const [camp, center] = await Promise.all([
      ReliefCamp.findOne({ $and: [filters.camps, { _id: req.params.id }] }).lean(),
      ReliefCenter.findOne({ $and: [filters.legacy, { _id: req.params.id }] }).lean(),
    ]);
    if (!camp && !center) return res.status(404).json({ error: 'Center not found.' });
    return res.json(dashboardCenter(camp || center, camp ? 'camp' : 'legacy'));
  } catch (error) {
    return next(error);
  }
});

router.get('/stats/disaster', authenticateToken, staffOnly, async (req, res, next) => {
  try {
    const centers = await listDashboardCenters(req.user);
    const totalCapacity = centers.reduce((sum, center) => sum + center.capacity, 0);
    const totalOccupancy = centers.reduce((sum, center) => sum + center.checked_in_occupancy, 0);
    const yesterday = Date.now() - 24 * 60 * 60 * 1000;
    res.json({
      totalCenters: centers.length,
      totalCapacity,
      totalOccupancy,
      availableSpace: centers.reduce((sum, center) => sum + center.available_capacity, 0),
      centersWithCriticalSupplies: centers.filter((center) => center.resources.food === 0 || center.resources.water === 0).length,
      recentlyUpdatedCenters: centers.filter((center) => new Date(center.last_updated).getTime() >= yesterday).length,
      averageOccupancyRate: totalCapacity ? (totalOccupancy / totalCapacity) * 100 : 0,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
