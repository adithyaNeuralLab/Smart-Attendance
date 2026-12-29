/**
 * Pure Utilities for Communications Hub:
 * - Targeted Announcement Matching (campus, role, dept, semester, section, subject, expiry)
 * - Profanity & Abuse Filtering for Two-Way Messaging
 * - Faculty Office-Hours Evaluator
 * - Quiet-Hours Window Evaluator (supports overnight midnight wrap)
 * - RFC 5545 PTM Calendar (.ics) Generator
 * - Notification Template Renderer (with EN fallback & India TRAI DLT validation)
 */

const PROFANITY_TERMS = [
  'idiot',
  'stupid',
  'moron',
  'shut up',
  'bastard',
  'damn',
  'crap',
  'fool',
  'loser',
  'harass',
  'abuse',
  'trash',
  'useless'
];

/**
 * Determines whether a user matches an announcement's targeting rules and expiry.
 * Staff/Admin/HoD authors always see announcements within their campus;
 * students/parents must satisfy role, department, semester, section, and subject filters.
 */
function matchesAnnouncementTarget(announcement, userCtx = {}, now = new Date()) {
  if (!announcement) return false;

  // Campus isolation
  if (
    announcement.campusId &&
    userCtx.campusId &&
    String(announcement.campusId) !== String(userCtx.campusId)
  ) {
    return false;
  }

  // Expiry check (staff/admin/hod can view expired if includeExpired=true)
  if (!userCtx.includeExpired && announcement.expiresAt) {
    const exp = new Date(announcement.expiresAt);
    if (!Number.isNaN(exp.getTime()) && exp.getTime() < now.getTime()) {
      return false;
    }
  }

  // Admin / HoD / Author visibility within campus
  if (
    userCtx.role === 'admin' ||
    (userCtx.userId &&
      announcement.createdBy &&
      String(announcement.createdBy) === String(userCtx.userId))
  ) {
    return true;
  }

  if (userCtx.role === 'hod') {
    if (
      announcement.targetDepartment &&
      userCtx.department &&
      announcement.targetDepartment !== userCtx.department
    ) {
      return false;
    }
    return true;
  }

  // Role filter
  const targetRoles =
    Array.isArray(announcement.targetRoles) && announcement.targetRoles.length > 0
      ? announcement.targetRoles
      : ['all'];
  if (!targetRoles.includes('all') && !targetRoles.includes(userCtx.role)) {
    return false;
  }

  // For parents, match against any of their linked wards' profiles (if provided)
  const profiles =
    userCtx.role === 'parent' && Array.isArray(userCtx.wardProfiles) && userCtx.wardProfiles.length
      ? userCtx.wardProfiles
      : [userCtx];

  return profiles.some((profile) => {
    if (
      announcement.targetDepartment &&
      profile.department &&
      announcement.targetDepartment !== profile.department
    ) {
      return false;
    }
    if (announcement.targetDepartment && !profile.department && userCtx.role !== 'teacher') {
      return false;
    }
    if (
      announcement.targetSemester !== null &&
      announcement.targetSemester !== undefined &&
      Number(announcement.targetSemester) > 0 &&
      Number(profile.semester) !== Number(announcement.targetSemester)
    ) {
      return false;
    }
    if (
      announcement.targetSection &&
      String(profile.section || '').toUpperCase() !==
        String(announcement.targetSection).toUpperCase()
    ) {
      return false;
    }
    if (announcement.targetSubjectId) {
      const enrolled = Array.isArray(profile.subjectIds)
        ? profile.subjectIds.map((id) => String(id))
        : [];
      if (!enrolled.includes(String(announcement.targetSubjectId))) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Profanity & abuse filter for student/parent <-> faculty messages.
 */
function filterMessageContent(rawText = '') {
  let cleaned = String(rawText || '').trim();
  const matchedTerms = [];

  for (const term of PROFANITY_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'gi');
    if (re.test(cleaned)) {
      matchedTerms.push(term);
      cleaned = cleaned.replace(re, (m) => '*'.repeat(m.length));
    }
  }

  return {
    cleaned,
    filtered: matchedTerms.length > 0,
    matchedTerms
  };
}

/**
 * Checks whether a timestamp falls within faculty office hours.
 */
function evaluateOfficeHours(officeHours = {}, now = new Date()) {
  const days =
    Array.isArray(officeHours.days) && officeHours.days.length > 0
      ? officeHours.days
      : [1, 2, 3, 4, 5];
  const startHour = Number.isFinite(Number(officeHours.startHour))
    ? Number(officeHours.startHour)
    : 9;
  const endHour = Number.isFinite(Number(officeHours.endHour)) ? Number(officeHours.endHour) : 17;

  const day = now.getDay();
  const hour = now.getHours();
  const withinOfficeHours = days.includes(day) && hour >= startHour && hour < endHour;

  const startStr = `${String(startHour).padStart(2, '0')}:00`;
  const endStr = `${String(endHour).padStart(2, '0')}:00`;
  return {
    withinOfficeHours,
    scheduleLabel: `Mon-Fri ${startStr}-${endStr}`,
    notice: withinOfficeHours
      ? 'Faculty is currently within office hours.'
      : `Outside faculty office hours (${startStr}-${endStr}); your message has been queued and faculty will reply during office hours.`
  };
}

function parseHhMmToMinutes(str, fallbackMinutes) {
  const match = String(str || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallbackMinutes;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return fallbackMinutes;
  return h * 60 + m;
}

/**
 * Evaluates whether `now` (or explicit `hhmm` override for deterministic tests) is inside Quiet Hours.
 * Supports both same-day ranges (e.g. 13:00-15:00) and overnight wrap-around ranges (e.g. 22:00-07:00).
 */
function isWithinQuietHours(quietHours = {}, now = new Date(), overrideHhMm = null) {
  if (!quietHours || !quietHours.enabled) return false;

  const startMin = parseHhMmToMinutes(quietHours.startTime, 22 * 60);
  const endMin = parseHhMmToMinutes(quietHours.endTime, 7 * 60);
  if (startMin === endMin) return false;

  let currentMin;
  if (overrideHhMm) {
    currentMin = parseHhMmToMinutes(overrideHhMm, 0);
  } else {
    currentMin = now.getHours() * 60 + now.getMinutes();
  }

  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight wrap (e.g., 22:00 -> 07:00)
  return currentMin >= startMin || currentMin < endMin;
}

function escapeIcsText(str = '') {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function toIcsTimestamp(dateString, hhmm) {
  const cleanDate = String(dateString || '2026-10-15').replace(/-/g, '');
  const parts = String(hhmm || '10:00').split(':');
  const hh = String(parts[0] || '10').padStart(2, '0');
  const mm = String(parts[1] || '00').padStart(2, '0');
  return `${cleanDate}T${hh}${mm}00`;
}

/**
 * Generates an RFC 5545 compliant .ics calendar invite for a PTM slot.
 */
function generatePtmIcs(slot) {
  const uid = `ptm-${String(slot._id || 'slot')}@smart-attendance.local`;
  const dtStamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const dtStart = toIcsTimestamp(slot.dateString, slot.startTime);
  const dtEnd = toIcsTimestamp(slot.dateString, slot.endTime);

  const summary = `Parent-Teacher Meeting: ${slot.facultyName}${slot.studentName ? ` (${slot.studentName})` : ''}`;
  const descriptionParts = [
    `Faculty: ${slot.facultyName}`,
    slot.department ? `Department: ${slot.department}` : '',
    slot.studentName ? `Student: ${slot.studentName} (${slot.studentUsn || ''})` : '',
    `Mode: ${slot.mode || 'In-Person'}`,
    slot.notes ? `Notes: ${slot.notes}` : ''
  ].filter(Boolean);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Smart Attendance Ecosystem//PTM Scheduler//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join(' | '))}`,
    `LOCATION:${escapeIcsText(slot.locationOrLink || 'Faculty Cabin')}`,
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    'DESCRIPTION:PTM Reminder (15 minutes)',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ];

  return lines.join('\r\n');
}

/**
 * Renders a localized notification template with {{variable}} substitution & EN fallback.
 */
function renderNotificationTemplate(template, locale = 'en', variables = {}) {
  const normalizedLocale = ['en', 'hi', 'kn'].includes(String(locale || '').toLowerCase())
    ? String(locale).toLowerCase()
    : 'en';
  const translations = template?.translations || {};
  const chosen = (translations[normalizedLocale] && translations[normalizedLocale].body
    ? translations[normalizedLocale]
    : null) ||
    translations.en || { subject: '', body: '' };

  const effectiveLocale =
    translations[normalizedLocale] && translations[normalizedLocale].body ? normalizedLocale : 'en';

  const interpolate = (str = '') =>
    String(str).replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, key) =>
      variables[key] !== undefined && variables[key] !== null
        ? String(variables[key])
        : `{{${key}}}`
    );

  const dltCompliant =
    template?.channel !== 'sms' ||
    (Boolean(template?.dltTemplateId) && /^\d{12,20}$/.test(String(template.dltTemplateId)));

  return {
    locale: effectiveLocale,
    fallbackUsed: effectiveLocale !== normalizedLocale,
    channel: template?.channel || 'email',
    dltTemplateId: template?.dltTemplateId || '',
    dltEntityId: template?.dltEntityId || '',
    senderId: template?.senderId || '',
    dltCompliant,
    subject: interpolate(chosen.subject || ''),
    body: interpolate(chosen.body || '')
  };
}

module.exports = {
  matchesAnnouncementTarget,
  filterMessageContent,
  evaluateOfficeHours,
  isWithinQuietHours,
  generatePtmIcs,
  renderNotificationTemplate
};
