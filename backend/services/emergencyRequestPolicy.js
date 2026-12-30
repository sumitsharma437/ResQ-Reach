const CATEGORY_QUALIFICATIONS = {
  medical: ['medical'],
  trapped: ['rescue'],
  flood: ['rescue'],
  food: ['relief'],
  shelter: ['relief'],
  other: ['relief', 'rescue'],
};

const RESOLUTION_OUTCOMES = ['assistance_provided', 'handoff_completed', 'no_assistance_needed'];

const TRANSITIONS = {
  submitted: ['acknowledged', 'cancelled', 'rejected'],
  acknowledged: ['assigned', 'cancelled', 'rejected'],
  assigned: ['acknowledged', 'accepted', 'cancelled', 'rejected'],
  accepted: ['en_route', 'cancelled', 'rejected'],
  en_route: ['arrived', 'cancelled'],
  arrived: ['in_progress'],
  in_progress: ['resolved'],
  resolved: [],
  cancelled: [],
  rejected: ['acknowledged', 'cancelled'],
};

const urgencyForCategory = (category) => {
  if (category === 'trapped' || category === 'flood') return 'critical';
  if (category === 'medical') return 'high';
  return 'normal';
};

const responderCanHandle = (category, qualifications) => {
  const required = CATEGORY_QUALIFICATIONS[category] || [];
  return required.some((qualification) => qualifications.includes(qualification));
};

const canTransition = (from, to) => (TRANSITIONS[from] || []).includes(to);
const canAssign = (status) => status === 'assigned' || canTransition(status, 'assigned');

const pending = ['submitted', 'acknowledged'];
const working = ['assigned', 'accepted', 'en_route', 'arrived', 'in_progress'];
const active = [...pending, ...working];
// Maintain the serialized status used by existing citizen and guest trackers.
const incidentState = status => status === 'submitted' ? 'PENDING' : status.toUpperCase();

module.exports = {
  pending, working, active, incidentState,
  CATEGORY_QUALIFICATIONS,
  RESOLUTION_OUTCOMES,
  TRANSITIONS,
  canAssign,
  canTransition,
  responderCanHandle,
  urgencyForCategory,
};
