const test = require('node:test');
const assert = require('node:assert/strict');

const {
  calculatePercentage,
  getAttendanceStatus,
  calculateEligibilityAdvice,
  calculateConsecutiveAbsences
} = require('../server/utils/attendanceMath');
const { escapeCsvCell, toCsv } = require('../server/utils/csvExporter');
const {
  escapeRegex,
  isValidObjectId,
  isValidDateString,
  validatePassword
} = require('../server/middleware/validate');
const { sanitizeValue } = require('../server/middleware/security');

test('attendanceMath.calculatePercentage excludes Leave from eligible denominator', () => {
  assert.equal(calculatePercentage(15, 5), 75);
  assert.equal(calculatePercentage(0, 0), 0);
  assert.equal(calculatePercentage(9, 1), 90);
});

test('attendanceMath.getAttendanceStatus returns correct tiers', () => {
  assert.equal(getAttendanceStatus(90), 'Excellent');
  assert.equal(getAttendanceStatus(89.99), 'Good');
  assert.equal(getAttendanceStatus(75), 'Good');
  assert.equal(getAttendanceStatus(74.99), 'Low Attendance');
});

test('attendanceMath.calculateEligibilityAdvice computes classes needed and safe margin', () => {
  const below = calculateEligibilityAdvice(6, 4, 75); // 60% -> need (0.75*10 - 6)/0.25 = 6 classes => 12/16 = 75%
  assert.equal(below.isEligible, false);
  assert.equal(below.classesNeededForTarget, 6);

  const above = calculateEligibilityAdvice(9, 1, 75); // 90% -> floor(9/0.75 - 10) = 2 classes => 9/12 = 75%
  assert.equal(above.isEligible, true);
  assert.equal(above.safeBunkMargin, 2);
});

test('attendanceMath.calculateConsecutiveAbsences stops on first non-Absent', () => {
  const recs = [
    { status: 'Absent' },
    { status: 'Absent' },
    { status: 'Present' },
    { status: 'Absent' }
  ];
  assert.equal(calculateConsecutiveAbsences(recs), 2);
});

test('csvExporter neutralizes formula injection and escapes quotes/commas', () => {
  assert.equal(escapeCsvCell('=CMD|"/C calc"!A0'), '"\'=CMD|""/C calc""!A0"');
  assert.equal(escapeCsvCell('+1+1'), "'+1+1");
  assert.equal(escapeCsvCell('-2+3'), "'-2+3");
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell('Hello, World'), '"Hello, World"');

  const csv = toCsv(['USN', 'Note'], [['1MS21CS001', '=1+1']]);
  assert.ok(csv.startsWith('\uFEFFUSN,Note'));
  assert.ok(csv.includes("'=1+1"));
});

test('validate helpers prevent ReDoS and validate ObjectIds & dates', () => {
  const escaped = escapeRegex('1MS21(CS)+[001].*');
  assert.equal(escaped, '1MS21\\(CS\\)\\+\\[001\\]\\.\\*');
  assert.doesNotThrow(() => new RegExp(escaped, 'i'));

  assert.equal(isValidObjectId('507f1f77bcf86cd799439011'), true);
  assert.equal(isValidObjectId('not-an-id'), false);
  assert.equal(isValidObjectId('123456789012'), false);

  assert.equal(isValidDateString('2026-12-06'), true);
  assert.equal(isValidDateString('2026-02-30'), false);
  assert.equal(isValidDateString('2026/12/06'), false);

  assert.ok(validatePassword('123', 6) !== null);
  assert.equal(validatePassword('secret123', 6), null);
});

test('security.sanitizeValue strips NoSQL operators, dotted keys, and prototype pollution keys', () => {
  const dirty = JSON.parse('{"email":{"$ne":null},"a.b":"bad","__proto__":{"polluted":true},"name":"Aarav\\u0000"}');
  const clean = sanitizeValue(dirty);
  assert.deepEqual(Object.keys(clean), ['email', 'name']);
  assert.deepEqual(clean.email, {});
  assert.equal(clean.name, 'Aarav');
  assert.equal(({}).polluted, undefined);
});
