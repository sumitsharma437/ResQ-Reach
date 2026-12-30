const STAY_CAMP_FIELDS = 'campId name address capacity admissionAllocations resources power lastUpdated';

const shelterStayView = (request) => ({
  requestId: request.requestId,
  status: request.status,
  familySize: request.familySize,
  camp: request.camp ? {
    campId: request.camp.campId,
    name: request.camp.name,
    address: request.camp.address,
    capacity: request.camp.capacity,
    admissionAllocations: request.camp.admissionAllocations,
    resources: request.camp.resources,
    power: request.camp.power,
    lastUpdated: request.camp.lastUpdated,
  } : null,
  checkedInAt: request.checkedInAt,
  plannedDepartureAt: request.plannedDepartureAt || null,
  checkoutNotifiedAt: request.checkoutNotifiedAt || null,
  checkedOutAt: request.checkedOutAt,
});

module.exports = { STAY_CAMP_FIELDS, shelterStayView };
