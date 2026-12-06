const EligibilityRule = require('../models/EligibilityRule');
const Campus = require('../models/Campus');

/**
 * Resolve minimum attendance percentage requirement by precedence:
 * Subject -> Semester -> Department -> Institution -> Campus Default -> 75%
 */
async function resolveEligibilityThreshold({ campusId = null, department = '', semester = null, subjectId = null } = {}) {
  const rules = await EligibilityRule.find({ active: true }).lean();

  if (subjectId) {
    const subjRule = rules.find((r) => r.scope === 'subject' && String(r.subjectId) === String(subjectId));
    if (subjRule) return subjRule.minPercentage;
  }

  if (department && semester) {
    const semRule = rules.find(
      (r) => r.scope === 'semester' && r.department === department && Number(r.semester) === Number(semester)
    );
    if (semRule) return semRule.minPercentage;
  }

  if (department) {
    const deptRule = rules.find((r) => r.scope === 'department' && r.department === department);
    if (deptRule) return deptRule.minPercentage;
  }

  const instRule = rules.find(
    (r) => r.scope === 'institution' && (!campusId || !r.campusId || String(r.campusId) === String(campusId))
  );
  if (instRule) return instRule.minPercentage;

  if (campusId) {
    const campus = await Campus.findById(campusId).lean();
    if (campus && typeof campus.defaultEligibilityThreshold === 'number') {
      return campus.defaultEligibilityThreshold;
    }
  }

  return 75;
}

module.exports = { resolveEligibilityThreshold };
