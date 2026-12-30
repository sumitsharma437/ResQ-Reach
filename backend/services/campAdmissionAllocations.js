const ReliefCamp = require('../models/ReliefCamp');

const allocationNames = ['food', 'water', 'medicine'];

const occupiedBeds = ({ total, available, reserved = 0 }) => total - available - reserved;

function allocationChanges(camp, people, provided = {}) {
  return Object.fromEntries(allocationNames.flatMap((name) => {
    const value = provided[name];
    if (value !== undefined) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`${name} allocations must be a non-negative whole number`);
      }
      return [[`admissionAllocations.${name}`, value]];
    }
    if (!people) return [];
    const remaining = camp.admissionAllocations?.[name] ?? (camp.capacity.total - occupiedBeds(camp.capacity));
    return [[`admissionAllocations.${name}`, Math.max(0, remaining - Math.max(0, people))]];
  }));
}

function changeCampOccupancy(filter, people, { session, reserved = false, now = new Date() }) {
  const bedField = reserved ? 'capacity.reserved' : 'capacity.available';
  const unoccupied = { $add: ['$capacity.available', { $ifNull: ['$capacity.reserved', 0] }] };
  const bounds = people > 0
    ? { [bedField]: { $gte: people } }
    : { $expr: { $lte: [{ $subtract: [unoccupied, people] }, '$capacity.total'] } };
  const changes = {
    [bedField]: { $subtract: [`$${bedField}`, people] },
    lastUpdated: now,
  };
  // MongoDB evaluates these expressions against the same pre-admission document.
  for (const name of allocationNames) {
    const field = `admissionAllocations.${name}`;
    changes[field] = { $max: [0, { $subtract: [{ $ifNull: [`$${field}`, unoccupied] }, Math.max(0, people)] }] };
  }
  return ReliefCamp.findOneAndUpdate({ $and: [filter, bounds] }, [
    { $set: changes },
  ], { session, returnDocument: 'after', updatePipeline: true }).select('campId');
}

module.exports = { changeCampOccupancy, allocationChanges, allocationNames, occupiedBeds };
