/**
 * Geospatial Haversine Distance & Campus Geofence Verification
 */

const EARTH_RADIUS_METERS = 6371000;

function toRadians(deg) {
  return (Number(deg) * Math.PI) / 180;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const aLat = Number(lat1);
  const aLng = Number(lng1);
  const bLat = Number(lat2);
  const bLng = Number(lng2);

  if ([aLat, aLng, bLat, bLng].some((v) => Number.isNaN(v))) {
    return null;
  }

  const dLat = toRadians(bLat - aLat);
  const dLng = toRadians(bLng - aLng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);

  const a =
    sinLat * sinLat +
    Math.cos(toRadians(aLat)) * Math.cos(toRadians(bLat)) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

function validateGeofence(studentLat, studentLng, fence) {
  if (!fence || fence.lat === undefined || fence.lng === undefined) {
    return { valid: true, distanceMeters: 0 };
  }
  const dist = haversineMeters(studentLat, studentLng, fence.lat, fence.lng);
  if (dist === null) {
    return { valid: false, distanceMeters: null, reason: 'Valid GPS coordinates (lat, lng) are required.' };
  }
  const radius = Number(fence.radiusMeters) || 500;
  return {
    valid: dist <= radius,
    distanceMeters: dist,
    radiusMeters: radius,
    reason: dist <= radius ? 'Within campus geofence' : `Outside campus geofence (${dist}m away, limit ${radius}m)`
  };
}

module.exports = { haversineMeters, validateGeofence };
