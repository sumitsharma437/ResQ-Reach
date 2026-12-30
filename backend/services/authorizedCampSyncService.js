const ReliefCamp = require('../models/ReliefCamp');

const validResource = (resource) => {
  if (resource === undefined) return { status: 'unknown', quantity: null, unit: null };
  if (!resource || typeof resource !== 'object' || Array.isArray(resource)) {
    throw new TypeError('Each resource must be an object');
  }
  const status = resource.status || 'unknown';
  if (!['available', 'limited', 'unavailable', 'unknown'].includes(status)) {
    throw new TypeError('Resource status is invalid');
  }
  const quantity = resource.quantity === undefined || resource.quantity === null
    ? null
    : Number(resource.quantity);
  if (quantity !== null && (!Number.isInteger(quantity) || quantity < 0)) {
    throw new TypeError('Resource quantity must be a non-negative integer');
  }
  return {
    status,
    quantity,
    unit: typeof resource.unit === 'string' ? resource.unit.slice(0, 30) : null,
    updatedAt: new Date(),
  };
};

const normalizeRecord = (record, provider, sourceUrl) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new TypeError('Each imported camp must be an object');
  }
  const { recordId, name, address, location, capacity } = record;
  if (typeof recordId !== 'string' || !recordId.trim()) {
    throw new TypeError('Each imported camp must include a source recordId');
  }
  if (typeof name !== 'string' || !name.trim() || typeof address !== 'string' || !address.trim()) {
    throw new TypeError('Each imported camp must include a name and address');
  }
  const coordinates = location?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length !== 2
    || !coordinates.every(Number.isFinite)
    || coordinates[0] < -180 || coordinates[0] > 180
    || coordinates[1] < -90 || coordinates[1] > 90) {
    throw new TypeError('Each imported camp must include GeoJSON [longitude, latitude] coordinates');
  }
  const total = Number(capacity?.total);
  const available = Number(capacity?.available);
  if (!Number.isInteger(total) || total < 0 || !Number.isInteger(available)
    || available < 0 || available > total) {
    throw new TypeError('Camp capacity must be non-negative integers and available cannot exceed total');
  }

  return {
    name: name.trim().slice(0, 160),
    address: address.trim().slice(0, 500),
    location: { type: 'Point', coordinates },
    contact: {
      phone: typeof record.contact?.phone === 'string' ? record.contact.phone.slice(0, 40) : '',
      email: typeof record.contact?.email === 'string' ? record.contact.email.slice(0, 254) : '',
    },
    capacity: { total, available },
    resources: {
      food: validResource(record.resources?.food),
      water: validResource(record.resources?.water),
      medicine: validResource(record.resources?.medicine),
      shelter: validResource(record.resources?.shelter),
    },
    source: {
      provider: provider.trim().slice(0, 100),
      recordId: recordId.trim().slice(0, 200),
      url: sourceUrl.trim().slice(0, 1000),
    },
    lastUpdated: new Date(),
  };
};

const syncAuthorizedCampRecords = async ({ provider, sourceUrl, records }) => {
  if (typeof provider !== 'string' || !provider.trim() || typeof sourceUrl !== 'string' || !sourceUrl.trim()) {
    throw new TypeError('An authorized provider name and source URL are required');
  }
  if (!Array.isArray(records) || records.length === 0 || records.length > 500) {
    throw new TypeError('records must contain between 1 and 500 camps');
  }

  const normalized = records.map((record) => normalizeRecord(record, provider, sourceUrl));
  const operations = normalized.map((record) => ({
    updateOne: {
      filter: {
        'source.provider': record.source.provider,
        'source.recordId': record.source.recordId,
      },
      update: {
        $set: record,
        $setOnInsert: {
          verificationStatus: 'pending',
          operationalStatus: 'unknown',
        },
      },
      upsert: true,
    },
  }));

  return ReliefCamp.bulkWrite(operations, { ordered: false });
};

module.exports = { syncAuthorizedCampRecords };
