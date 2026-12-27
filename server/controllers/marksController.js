const Assessment = require('../models/Assessment');
const MarkEntry = require('../models/MarkEntry');
const GradeScale = require('../models/GradeScale');
const SemesterResult = require('../models/SemesterResult');
const Subject = require('../models/Subject');
const Student = require('../models/Student');
const AttendanceRecord = require('../models/AttendanceRecord');
const { isValidObjectId, isValidDateString, asCleanString } = require('../middleware/validate');
const { ensureSubjectAccess, toDateString } = require('./attendanceController');
const { calculatePercentage } = require('../utils/attendanceMath');
const {
  resolveGradeFromScale,
  computeSubjectWeightedPercentage,
  computeSgpa,
  computeCgpa,
  computeRankBand,
  computePearsonCorrelation,
  computeCoAttainmentLevel
} = require('../utils/marksMath');
const { toCsv } = require('../utils/csvExporter');
const { recordAudit } = require('../utils/auditLogger');
const { invalidateAttendanceCaches } = require('../services/cacheService');
const { AppError } = require('../utils/AppError');

const ALLOWED_ASSESSMENT_TYPES = new Set(['IA1', 'IA2', 'Assignment', 'Lab', 'Quiz']);

async function resolveCampusGradeScale(campusId = null) {
  let scale = campusId ? await GradeScale.findOne({ campusId }).lean() : null;
  if (!scale) {
    scale = await GradeScale.findOne({ campusId: null }).lean();
  }
  if (!scale) {
    scale = await GradeScale.create({
      campusId: campusId || null,
      name: 'Standard 10-Point CBCS Grade Scale',
      maxGradePoint: 10,
      passPercentage: 40,
      bands: GradeScale.DEFAULT_GRADE_BANDS
    });
    return scale.toObject();
  }
  return scale;
}

/**
 * Recompute and sync each affected student's internalScore (weighted avg across assessments)
 * and optionally persist SemesterResult snapshot.
 */
async function syncStudentInternalScores(
  studentIds = [],
  campusId = null,
  persistSemesterResults = false
) {
  if (!studentIds.length) return;
  const scale = await resolveCampusGradeScale(campusId);

  const [students, allEntries] = await Promise.all([
    Student.find({ _id: { $in: studentIds } })
      .select('_id department semester section campusId')
      .lean(),
    MarkEntry.find({ studentId: { $in: studentIds } })
      .populate('assessmentId', 'maxMarks weight subjectId locked')
      .lean()
  ]);

  const entriesByStudent = new Map();
  for (const e of allEntries) {
    if (!e.assessmentId) continue;
    const sid = String(e.studentId);
    if (!entriesByStudent.has(sid)) entriesByStudent.set(sid, []);
    entriesByStudent.get(sid).push(e);
  }

  for (const st of students) {
    const stEntries = entriesByStudent.get(String(st._id)) || [];
    if (stEntries.length === 0) continue;

    // Group entries by subject
    const bySubj = new Map();
    for (const e of stEntries) {
      const subId = String(e.subjectId);
      if (!bySubj.has(subId)) bySubj.set(subId, []);
      bySubj.get(subId).push({
        marks: e.marks,
        absentFlag: e.absentFlag,
        maxMarks: e.assessmentId.maxMarks,
        weight: e.assessmentId.weight
      });
    }

    const subjPcts = [];
    for (const items of bySubj.values()) {
      const { weightedPercentage } = computeSubjectWeightedPercentage(items);
      subjPcts.push(weightedPercentage);
    }

    const avgInternal =
      subjPcts.length > 0 ? Math.round(subjPcts.reduce((a, b) => a + b, 0) / subjPcts.length) : 78;

    await Student.findByIdAndUpdate(st._id, {
      $set: { internalScore: Math.min(100, Math.max(0, avgInternal)) }
    });

    if (persistSemesterResults) {
      const enrolledSubjects = await Subject.find({
        department: st.department,
        semester: st.semester,
        section: st.section
      }).lean();

      const subjectResults = enrolledSubjects.map((subj) => {
        const items = bySubj.get(String(subj._id)) || [];
        const { weightedPercentage } = computeSubjectWeightedPercentage(items);
        const gradeInfo = resolveGradeFromScale(weightedPercentage, scale);
        return {
          subjectId: subj._id,
          subjectCode: subj.subjectCode,
          subjectName: subj.subjectName,
          credits: subj.credits || 4,
          weightedPercentage,
          grade: gradeInfo.grade,
          gradePoint: gradeInfo.gradePoint,
          passed: gradeInfo.passed
        };
      });

      const { sgpa, totalCredits } = computeSgpa(subjectResults);
      const priorResults = await SemesterResult.find({
        studentId: st._id,
        semester: { $ne: st.semester }
      }).lean();
      const { cgpa } = computeCgpa([...priorResults, { sgpa, totalCredits }]);

      await SemesterResult.findOneAndUpdate(
        { studentId: st._id, semester: st.semester, academicYear: '2026-2027' },
        {
          $set: {
            campusId: st.campusId || campusId || null,
            subjectResults,
            totalCredits,
            sgpa,
            cgpa,
            locked: true
          }
        },
        { upsert: true }
      );
    }
  }
}

// 1. GET /api/v1/marks/assessments (Faculty / HoD / Admin)
exports.getAssessments = async (req, res, next) => {
  try {
    const { subjectId, type, locked } = req.query;
    const filter = {};
    if (req.user.campusId) {
      filter.$or = [{ campusId: req.user.campusId }, { campusId: null }];
    }
    if (req.user.role === 'hod' && req.user.department) {
      filter.department = req.user.department;
    }
    if (subjectId) {
      if (!isValidObjectId(String(subjectId)))
        return next(AppError.badRequest('Invalid subjectId.'));
      filter.subjectId = subjectId;
    }
    if (type && ALLOWED_ASSESSMENT_TYPES.has(String(type))) {
      filter.type = String(type);
    }
    if (locked === 'true') filter.locked = true;
    else if (locked === 'false') filter.locked = false;

    const assessments = await Assessment.find(filter)
      .populate('subjectId', 'subjectCode subjectName department semester section')
      .populate('createdBy', 'name role')
      .sort({ dateString: -1, createdAt: -1 })
      .limit(200)
      .lean();

    res.status(200).json({ success: true, count: assessments.length, data: assessments });
  } catch (err) {
    next(err);
  }
};

// 2. POST /api/v1/marks/assessments (Faculty / HoD / Admin)
exports.createAssessment = async (req, res, next) => {
  try {
    const {
      title,
      type,
      subjectId,
      maxMarks,
      weight = 20,
      date,
      coPoEnabled = false,
      courseOutcomes = [],
      programOutcomes = [],
      coAttainmentTargetPct = 60
    } = req.body;

    if (!subjectId || !isValidObjectId(String(subjectId))) {
      return next(AppError.badRequest('Valid subjectId is required.'));
    }
    if (!ALLOWED_ASSESSMENT_TYPES.has(String(type))) {
      return next(
        AppError.badRequest('Assessment type must be IA1, IA2, Assignment, Lab, or Quiz.')
      );
    }
    const maxM = Number(maxMarks);
    if (!Number.isFinite(maxM) || maxM < 1 || maxM > 500) {
      return next(AppError.badRequest('maxMarks must be a number between 1 and 500.'));
    }
    const wt = Number(weight);
    if (!Number.isFinite(wt) || wt < 0 || wt > 100) {
      return next(AppError.badRequest('weight must be between 0 and 100.'));
    }

    const subject = await Subject.findById(subjectId);
    if (!subject) return next(AppError.notFound('Subject not found.'));

    const dateString = toDateString(date && isValidDateString(String(date)) ? date : new Date());
    if (!(await ensureSubjectAccess(req.user, subject, dateString))) {
      return next(
        AppError.forbidden('You are not assigned to create assessments for this subject.')
      );
    }

    const cleanCos = Array.isArray(courseOutcomes)
      ? courseOutcomes.map((c) => asCleanString(String(c), 20).toUpperCase()).filter(Boolean)
      : typeof courseOutcomes === 'string'
        ? courseOutcomes
            .split(',')
            .map((c) => asCleanString(c, 20).toUpperCase())
            .filter(Boolean)
        : [];
    const cleanPos = Array.isArray(programOutcomes)
      ? programOutcomes.map((p) => asCleanString(String(p), 20).toUpperCase()).filter(Boolean)
      : typeof programOutcomes === 'string'
        ? programOutcomes
            .split(',')
            .map((p) => asCleanString(p, 20).toUpperCase())
            .filter(Boolean)
        : [];

    const assessment = await Assessment.create({
      title: asCleanString(title || `${subject.subjectCode} ${type}`, 140),
      type,
      subjectId: subject._id,
      campusId: subject.campusId || req.user.campusId || null,
      department: subject.department,
      semester: subject.semester,
      section: subject.section,
      maxMarks: maxM,
      weight: wt,
      date: new Date(`${dateString}T09:00:00Z`),
      dateString,
      createdBy: req.user._id,
      coPoEnabled: Boolean(coPoEnabled),
      courseOutcomes: cleanCos,
      programOutcomes: cleanPos,
      coAttainmentTargetPct: Math.min(100, Math.max(0, Number(coAttainmentTargetPct) || 60))
    });

    await recordAudit({
      req,
      action: 'ASSESSMENT_CREATED',
      targetType: 'Assessment',
      targetId: assessment._id,
      details: `Created ${type} '${assessment.title}' (max=${maxM}, weight=${wt}%) for ${subject.subjectCode}`
    });

    res.status(201).json({ success: true, message: 'Assessment created.', data: assessment });
  } catch (err) {
    next(err);
  }
};

// 3. GET /api/v1/marks/assessments/:id/grid — Faculty Marks-Entry Grid
exports.getAssessmentGrid = async (req, res, next) => {
  try {
    const assessment = await Assessment.findById(req.params.id)
      .populate('subjectId', 'subjectCode subjectName department semester section')
      .lean();
    if (!assessment) return next(AppError.notFound('Assessment not found.'));

    if (
      req.user.campusId &&
      assessment.campusId &&
      String(assessment.campusId) !== String(req.user.campusId)
    ) {
      return next(AppError.forbidden('Assessment outside your campus scope.'));
    }

    const subj = assessment.subjectId;
    const [students, entries] = await Promise.all([
      Student.find({
        department: subj.department,
        semester: subj.semester,
        section: subj.section
      })
        .select('_id usn name email')
        .sort({ usn: 1 })
        .lean(),
      MarkEntry.find({ assessmentId: assessment._id }).lean()
    ]);

    const entryMap = new Map(entries.map((e) => [String(e.studentId), e]));
    const rows = students.map((st) => {
      const e = entryMap.get(String(st._id));
      return {
        studentId: st._id,
        usn: st.usn,
        name: st.name,
        marks: e ? e.marks : null,
        absentFlag: e ? Boolean(e.absentFlag) : false,
        remarks: e ? e.remarks || '' : ''
      };
    });

    res.status(200).json({
      success: true,
      data: {
        assessment,
        rows
      }
    });
  } catch (err) {
    next(err);
  }
};

// 4. PUT /api/v1/marks/assessments/:id/entries — Bulk Save / Excel Paste (Blocked if Locked!)
exports.saveAssessmentMarks = async (req, res, next) => {
  try {
    const assessment = await Assessment.findById(req.params.id).populate('subjectId');
    if (!assessment) return next(AppError.notFound('Assessment not found.'));

    if (assessment.locked) {
      return res.status(423).json({
        success: false,
        code: 'ASSESSMENT_LOCKED',
        message: `Assessment '${assessment.title}' is locked after HoD approval and cannot be modified.`
      });
    }

    if (!(await ensureSubjectAccess(req.user, assessment.subjectId, assessment.dateString))) {
      return next(AppError.forbidden('Not authorized to enter marks for this subject.'));
    }

    const entries = Array.isArray(req.body.entries) ? req.body.entries : [];
    if (entries.length === 0) {
      return next(AppError.badRequest('Provide a non-empty entries array.'));
    }

    // Support lookup by studentId OR by USN (for Excel/CSV bulk paste)
    const usnsToLookup = entries
      .filter((e) => !e.studentId && e.usn)
      .map((e) => asCleanString(String(e.usn), 40).toUpperCase());
    const usnDocs = usnsToLookup.length
      ? await Student.find({ usn: { $in: usnsToLookup } })
          .select('_id usn')
          .lean()
      : [];
    const usnToId = new Map(usnDocs.map((s) => [s.usn, String(s._id)]));

    const validated = [];
    for (const item of entries) {
      const resolvedId = item.studentId
        ? String(item.studentId)
        : item.usn
          ? usnToId.get(asCleanString(String(item.usn), 40).toUpperCase())
          : null;

      if (!resolvedId || !isValidObjectId(resolvedId)) {
        return next(
          AppError.badRequest(
            `Invalid or unknown student identifier in entry (${item.usn || item.studentId}).`
          )
        );
      }

      const absentFlag = Boolean(item.absentFlag);
      const rawMarks = absentFlag ? 0 : Number(item.marks);

      if (!Number.isFinite(rawMarks) || rawMarks < 0) {
        return next(AppError.badRequest('Marks must be a non-negative number.'));
      }
      if (rawMarks > assessment.maxMarks) {
        return next(
          AppError.badRequest(
            `Marks (${rawMarks}) cannot exceed maxMarks (${assessment.maxMarks}).`,
            { maxMarks: assessment.maxMarks, provided: rawMarks },
            'MARKS_EXCEED_MAX'
          )
        );
      }

      validated.push({
        studentId: resolvedId,
        marks: Number(rawMarks.toFixed(2)),
        absentFlag,
        remarks: asCleanString(item.remarks || '', 200)
      });
    }

    for (const row of validated) {
      await MarkEntry.findOneAndUpdate(
        { studentId: row.studentId, assessmentId: assessment._id },
        {
          $set: {
            subjectId: assessment.subjectId._id,
            campusId: assessment.campusId || null,
            marks: row.marks,
            absentFlag: row.absentFlag,
            remarks: row.remarks,
            enteredBy: req.user._id
          }
        },
        { upsert: true, runValidators: true }
      );
    }

    await syncStudentInternalScores(
      validated.map((v) => v.studentId),
      assessment.campusId || null,
      false
    );
    await invalidateAttendanceCaches();

    await recordAudit({
      req,
      action: 'MARKS_ENTERED',
      targetType: 'Assessment',
      targetId: assessment._id,
      details: `Saved ${validated.length} mark entries for '${assessment.title}' (${assessment.subjectId.subjectCode})`
    });

    res.status(200).json({
      success: true,
      message: `Saved ${validated.length} mark entries for ${assessment.title}.`,
      savedCount: validated.length
    });
  } catch (err) {
    next(err);
  }
};

// 5. POST /api/v1/marks/assessments/:id/lock — HoD / Admin Approval Lock
exports.lockAssessment = async (req, res, next) => {
  try {
    const assessment = await Assessment.findById(req.params.id).populate('subjectId');
    if (!assessment) return next(AppError.notFound('Assessment not found.'));

    assessment.locked = true;
    assessment.lockedBy = req.user._id;
    assessment.lockedByName = req.user.name;
    assessment.lockedAt = new Date();
    await assessment.save();

    // Persist SemesterResults for enrolled students in this section
    const students = await Student.find({
      department: assessment.department,
      semester: assessment.semester,
      section: assessment.section
    })
      .select('_id')
      .lean();
    await syncStudentInternalScores(
      students.map((s) => s._id),
      assessment.campusId || null,
      true
    );

    await recordAudit({
      req,
      action: 'ASSESSMENT_LOCKED',
      targetType: 'Assessment',
      targetId: assessment._id,
      details: `${req.user.name} (${req.user.role}) approved and locked '${assessment.title}'`
    });

    res.status(200).json({
      success: true,
      message: `Assessment '${assessment.title}' approved and locked.`,
      data: assessment
    });
  } catch (err) {
    next(err);
  }
};

// 6. POST /api/v1/marks/assessments/:id/unlock — Admin-Only Emergency Unlock
exports.unlockAssessment = async (req, res, next) => {
  try {
    const assessment = await Assessment.findById(req.params.id);
    if (!assessment) return next(AppError.notFound('Assessment not found.'));

    assessment.locked = false;
    assessment.lockedBy = null;
    assessment.lockedByName = '';
    assessment.lockedAt = null;
    await assessment.save();

    await recordAudit({
      req,
      action: 'ASSESSMENT_UNLOCKED',
      targetType: 'Assessment',
      targetId: assessment._id,
      details: `Admin ${req.user.name} unlocked '${assessment.title}'`
    });

    res.status(200).json({ success: true, message: 'Assessment unlocked.', data: assessment });
  } catch (err) {
    next(err);
  }
};

// 7. GET & PUT /api/v1/marks/grade-scale — Campus-Configurable GradeScale
exports.getGradeScale = async (req, res, next) => {
  try {
    const scale = await resolveCampusGradeScale(req.user.campusId || null);
    res.status(200).json({ success: true, data: scale });
  } catch (err) {
    next(err);
  }
};

exports.updateGradeScale = async (req, res, next) => {
  try {
    const { name, passPercentage = 40, bands } = req.body;
    if (!Array.isArray(bands) || bands.length < 2) {
      return next(AppError.badRequest('Provide at least 2 grade bands.'));
    }

    const cleanBands = bands.map((b) => ({
      grade: asCleanString(String(b.grade || ''), 8).toUpperCase(),
      minPercentage: Math.min(100, Math.max(0, Number(b.minPercentage) || 0)),
      gradePoint: Math.min(10, Math.max(0, Number(b.gradePoint) || 0)),
      description: asCleanString(String(b.description || ''), 60)
    }));

    const scale = await GradeScale.findOneAndUpdate(
      { campusId: req.user.campusId || null },
      {
        $set: {
          name: asCleanString(name || 'Campus Grade Scale', 100),
          passPercentage: Math.min(100, Math.max(0, Number(passPercentage) || 40)),
          bands: cleanBands,
          updatedBy: req.user._id
        }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    await recordAudit({
      req,
      action: 'GRADE_SCALE_UPDATED',
      targetType: 'GradeScale',
      targetId: scale._id,
      details: `Updated campus grade scale '${scale.name}' (${cleanBands.length} bands)`
    });

    res.status(200).json({ success: true, message: 'Campus grade scale updated.', data: scale });
  } catch (err) {
    next(err);
  }
};

// 8. GET /api/v1/marks/student/me — Student Personal Marks, Anonymized Rank Band & SGPA/CGPA
exports.getMyMarksAndGpa = async (req, res, next) => {
  try {
    const student = await Student.findById(req.user.id).select('-passwordHash').lean();
    if (!student) return next(AppError.notFound('Student not found.'));

    const scale = await resolveCampusGradeScale(student.campusId || null);

    const [subjects, cohortStudents] = await Promise.all([
      Subject.find({
        department: student.department,
        semester: student.semester,
        section: student.section
      })
        .sort({ subjectCode: 1 })
        .lean(),
      Student.find({
        department: student.department,
        semester: student.semester,
        section: student.section
      })
        .select('_id')
        .lean()
    ]);

    const subjectIds = subjects.map((s) => s._id);
    const cohortIds = cohortStudents.map((s) => s._id);

    const [assessments, allCohortEntries, priorSemesters] = await Promise.all([
      Assessment.find({ subjectId: { $in: subjectIds } })
        .sort({ dateString: 1 })
        .lean(),
      MarkEntry.find({ subjectId: { $in: subjectIds }, studentId: { $in: cohortIds } }).lean(),
      SemesterResult.find({ studentId: student._id, semester: { $ne: student.semester } })
        .sort({ semester: 1 })
        .lean()
    ]);

    const assessMap = new Map(assessments.map((a) => [String(a._id), a]));

    // Build per-subject cohort weighted percentages (anonymized — NEVER return peer IDs/names)
    const subjDetails = [];
    for (const subj of subjects) {
      const sid = String(subj._id);
      const subjAssessments = assessments.filter((a) => String(a.subjectId) === sid);

      const entriesByCohortStudent = new Map();
      for (const e of allCohortEntries) {
        if (String(e.subjectId) !== sid) continue;
        const aDoc = assessMap.get(String(e.assessmentId));
        if (!aDoc) continue;
        const stKey = String(e.studentId);
        if (!entriesByCohortStudent.has(stKey)) entriesByCohortStudent.set(stKey, []);
        entriesByCohortStudent.get(stKey).push({
          assessmentId: aDoc._id,
          title: aDoc.title,
          type: aDoc.type,
          dateString: aDoc.dateString,
          maxMarks: aDoc.maxMarks,
          weight: aDoc.weight,
          locked: aDoc.locked,
          marks: e.marks,
          absentFlag: e.absentFlag,
          remarks: e.remarks
        });
      }

      const myEntries = entriesByCohortStudent.get(String(student._id)) || [];
      const myWeighted = computeSubjectWeightedPercentage(myEntries);
      const myGrade = resolveGradeFromScale(myWeighted.weightedPercentage, scale);

      const cohortWeightedPcts = [];
      for (const items of entriesByCohortStudent.values()) {
        cohortWeightedPcts.push(computeSubjectWeightedPercentage(items).weightedPercentage);
      }

      const rankBand = computeRankBand(myWeighted.weightedPercentage, cohortWeightedPcts);

      subjDetails.push({
        subjectId: sid,
        subjectCode: subj.subjectCode,
        subjectName: subj.subjectName,
        credits: subj.credits || 4,
        assessmentsCount: subjAssessments.length,
        entries: myEntries,
        weightedPercentage: myWeighted.weightedPercentage,
        grade: myGrade.grade,
        gradePoint: myGrade.gradePoint,
        passed: myGrade.passed,
        classAverage: rankBand.classAverage,
        rankBand: rankBand.band,
        percentile: rankBand.percentile,
        cohortSize: rankBand.cohortSize
      });
    }

    const gradedSubjects = subjDetails.filter((s) => s.entries.length > 0);
    const { sgpa, totalCredits } = computeSgpa(
      gradedSubjects.length > 0 ? gradedSubjects : subjDetails
    );
    const { cgpa, cumulativeCredits } = computeCgpa([
      ...priorSemesters.map((p) => ({ sgpa: p.sgpa, totalCredits: p.totalCredits })),
      { sgpa, totalCredits }
    ]);

    res.status(200).json({
      success: true,
      data: {
        semester: student.semester,
        gradeScaleName: scale.name,
        sgpa,
        totalCredits,
        cgpa,
        cumulativeCredits,
        priorSemesters: priorSemesters.map((p) => ({
          semester: p.semester,
          academicYear: p.academicYear,
          sgpa: p.sgpa,
          totalCredits: p.totalCredits
        })),
        subjects: subjDetails
      }
    });
  } catch (err) {
    next(err);
  }
};

// 9. POST /api/v1/marks/student/cgpa-simulate — Interactive SGPA/CGPA Calculator
exports.simulateCgpa = async (req, res, next) => {
  try {
    const scale = await resolveCampusGradeScale(req.user.campusId || null);
    const currentSubjects = Array.isArray(req.body.subjects) ? req.body.subjects : [];
    const priorSemesters = Array.isArray(req.body.priorSemesters) ? req.body.priorSemesters : [];

    const evaluated = currentSubjects.map((s) => {
      const g = resolveGradeFromScale(Number(s.percentage) || 0, scale);
      return {
        subjectCode: asCleanString(String(s.subjectCode || ''), 20),
        credits: Math.max(1, Number(s.credits) || 4),
        percentage: Number(s.percentage) || 0,
        grade: g.grade,
        gradePoint: g.gradePoint,
        passed: g.passed
      };
    });

    const { sgpa, totalCredits } = computeSgpa(evaluated);
    const { cgpa, cumulativeCredits } = computeCgpa([
      ...priorSemesters.map((p) => ({
        sgpa: Math.min(10, Math.max(0, Number(p.sgpa) || 0)),
        totalCredits: Math.max(0, Number(p.totalCredits) || 0)
      })),
      { sgpa, totalCredits }
    ]);

    res.status(200).json({
      success: true,
      data: { sgpa, totalCredits, cgpa, cumulativeCredits, evaluated }
    });
  } catch (err) {
    next(err);
  }
};

// 10. GET /api/v1/marks/correlation — Attendance vs Marks Scatter + Pearson r + HoD Impact Insight
exports.getAttendanceMarksCorrelation = async (req, res, next) => {
  try {
    const studentFilter = {};
    if (req.user.campusId) {
      studentFilter.$or = [{ campusId: req.user.campusId }, { campusId: null }];
    }
    if (req.query.department)
      studentFilter.department = asCleanString(String(req.query.department), 100);
    else if (req.user.role === 'hod' && req.user.department)
      studentFilter.department = req.user.department;

    const students = await Student.find(studentFilter)
      .select('_id usn name department semester section')
      .lean();
    const studentIds = students.map((s) => s._id);

    const [attAgg, markEntries, subjects] = await Promise.all([
      AttendanceRecord.aggregate([
        { $match: { studentId: { $in: studentIds } } },
        {
          $group: {
            _id: { studentId: '$studentId', subjectId: '$subjectId' },
            present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
            absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } }
          }
        }
      ]),
      MarkEntry.find({ studentId: { $in: studentIds } })
        .populate('assessmentId', 'maxMarks weight')
        .lean(),
      Subject.find().select('_id subjectCode subjectName department').lean()
    ]);

    // Overall attendance & marks per student
    const studentAtt = new Map();
    const studentSubjAtt = new Map();
    for (const row of attAgg) {
      const sid = String(row._id.studentId);
      const subId = String(row._id.subjectId);
      if (!studentAtt.has(sid)) studentAtt.set(sid, { present: 0, absent: 0 });
      studentAtt.get(sid).present += row.present;
      studentAtt.get(sid).absent += row.absent;
      studentSubjAtt.set(`${sid}:${subId}`, calculatePercentage(row.present, row.absent));
    }

    const studentSubjMarks = new Map();
    for (const e of markEntries) {
      if (!e.assessmentId) continue;
      const key = `${String(e.studentId)}:${String(e.subjectId)}`;
      if (!studentSubjMarks.has(key)) studentSubjMarks.set(key, []);
      studentSubjMarks.get(key).push({
        marks: e.marks,
        absentFlag: e.absentFlag,
        maxMarks: e.assessmentId.maxMarks,
        weight: e.assessmentId.weight
      });
    }

    const scatterPoints = [];
    const highAttMarks = [];
    const lowAttMarks = [];

    for (const st of students) {
      const sid = String(st._id);
      const att = studentAtt.get(sid);
      if (!att || att.present + att.absent === 0) continue;
      const attendancePct = calculatePercentage(att.present, att.absent);

      const subjWeightedList = [];
      for (const [k, items] of studentSubjMarks.entries()) {
        if (k.startsWith(`${sid}:`)) {
          subjWeightedList.push(computeSubjectWeightedPercentage(items).weightedPercentage);
        }
      }
      if (subjWeightedList.length === 0) continue;

      const marksPct = Number(
        (subjWeightedList.reduce((a, b) => a + b, 0) / subjWeightedList.length).toFixed(2)
      );

      scatterPoints.push({
        studentId: sid,
        usn: st.usn,
        name: st.name,
        department: st.department,
        attendancePct,
        marksPct
      });

      if (attendancePct >= 75) highAttMarks.push(marksPct);
      else lowAttMarks.push(marksPct);
    }

    const overallR = computePearsonCorrelation(
      scatterPoints.map((p) => p.attendancePct),
      scatterPoints.map((p) => p.marksPct)
    );

    const subjectCorrelations = [];
    for (const subj of subjects) {
      const subId = String(subj._id);
      const xs = [];
      const ys = [];
      for (const st of students) {
        const key = `${String(st._id)}:${subId}`;
        if (!studentSubjAtt.has(key) || !studentSubjMarks.has(key)) continue;
        xs.push(studentSubjAtt.get(key));
        ys.push(computeSubjectWeightedPercentage(studentSubjMarks.get(key)).weightedPercentage);
      }
      if (xs.length === 0) continue;
      subjectCorrelations.push({
        subjectId: subId,
        subjectCode: subj.subjectCode,
        subjectName: subj.subjectName,
        sampleSize: xs.length,
        correlationR: computePearsonCorrelation(xs, ys),
        avgAttendancePct: Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1)),
        avgMarksPct: Number((ys.reduce((a, b) => a + b, 0) / ys.length).toFixed(1))
      });
    }

    const avgHigh =
      highAttMarks.length > 0
        ? Number((highAttMarks.reduce((a, b) => a + b, 0) / highAttMarks.length).toFixed(1))
        : null;
    const avgLow =
      lowAttMarks.length > 0
        ? Number((lowAttMarks.reduce((a, b) => a + b, 0) / lowAttMarks.length).toFixed(1))
        : null;
    const impactDelta =
      avgHigh !== null && avgLow !== null ? Number((avgHigh - avgLow).toFixed(1)) : null;

    let hodImpactInsight =
      'Insufficient paired attendance and marks records to compute impact yet.';
    if (impactDelta !== null) {
      hodImpactInsight = `Students with >=75% attendance average ${avgHigh}% marks vs ${avgLow}% for peers below 75% (${impactDelta >= 0 ? '+' : ''}${impactDelta}% impact, Pearson r = ${overallR}).`;
    } else if (scatterPoints.length > 0) {
      hodImpactInsight = `Tracked ${scatterPoints.length} students with paired attendance & marks (Pearson r = ${overallR}).`;
    }

    res.status(200).json({
      success: true,
      data: {
        overallCorrelationR: overallR,
        sampleSize: scatterPoints.length,
        avgMarksAbove75: avgHigh,
        avgMarksBelow75: avgLow,
        impactDeltaPct: impactDelta,
        hodImpactInsight,
        scatterPoints,
        subjectCorrelations
      }
    });
  } catch (err) {
    next(err);
  }
};

// 11. GET /api/v1/marks/co-po — NBA / NAAC CO/PO Attainment Report
exports.getCoPoReport = async (req, res, next) => {
  try {
    const filter = { coPoEnabled: true };
    if (req.user.campusId) {
      filter.$or = [{ campusId: req.user.campusId }, { campusId: null }];
    }
    if (req.query.subjectId && isValidObjectId(String(req.query.subjectId))) {
      filter.subjectId = req.query.subjectId;
    }

    const assessments = await Assessment.find(filter)
      .populate('subjectId', 'subjectCode subjectName department semester')
      .sort({ dateString: 1 })
      .lean();

    const assessIds = assessments.map((a) => a._id);
    const entries = await MarkEntry.find({ assessmentId: { $in: assessIds } }).lean();
    const entriesByAssess = new Map();
    for (const e of entries) {
      const k = String(e.assessmentId);
      if (!entriesByAssess.has(k)) entriesByAssess.set(k, []);
      entriesByAssess.get(k).push(e);
    }

    const rows = assessments.map((a) => {
      const list = entriesByAssess.get(String(a._id)) || [];
      const targetMarks = (a.coAttainmentTargetPct / 100) * a.maxMarks;
      const attainedCount = list.filter((e) => !e.absentFlag && e.marks >= targetMarks).length;
      const attainedPct =
        list.length > 0 ? Number(((attainedCount / list.length) * 100).toFixed(1)) : 0;
      const avgPct =
        list.length > 0
          ? Number(
              (
                (list.reduce((s, e) => s + (e.absentFlag ? 0 : e.marks), 0) /
                  (list.length * Math.max(1, a.maxMarks))) *
                100
              ).toFixed(1)
            )
          : 0;

      return {
        assessmentId: a._id,
        title: a.title,
        type: a.type,
        dateString: a.dateString,
        subjectCode: a.subjectId?.subjectCode || '',
        subjectName: a.subjectId?.subjectName || '',
        courseOutcomes: a.courseOutcomes || [],
        programOutcomes: a.programOutcomes || [],
        targetPct: a.coAttainmentTargetPct,
        studentsEvaluated: list.length,
        studentsAttained: attainedCount,
        attainedStudentsPct: attainedPct,
        averageScorePct: avgPct,
        nbaAttainmentLevel: computeCoAttainmentLevel(attainedPct)
      };
    });

    res.status(200).json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    next(err);
  }
};

// 12. GET /api/v1/marks/export/csv — Formula-Injection-Safe Marks or CO/PO CSV Export
exports.exportMarksCsv = async (req, res, next) => {
  try {
    const mode = req.query.type === 'copo' ? 'copo' : 'marks';

    if (mode === 'copo') {
      const filter = { coPoEnabled: true };
      if (req.user.campusId) filter.$or = [{ campusId: req.user.campusId }, { campusId: null }];
      if (req.query.subjectId && isValidObjectId(String(req.query.subjectId))) {
        filter.subjectId = req.query.subjectId;
      }

      const assessments = await Assessment.find(filter)
        .populate('subjectId', 'subjectCode subjectName')
        .sort({ dateString: 1 })
        .lean();
      const entries = await MarkEntry.find({
        assessmentId: { $in: assessments.map((a) => a._id) }
      }).lean();
      const map = new Map();
      for (const e of entries) {
        const k = String(e.assessmentId);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(e);
      }

      const headers = [
        'Subject Code',
        'Assessment',
        'Type',
        'Date',
        'Course Outcomes (CO)',
        'Program Outcomes (PO)',
        'Target %',
        'Evaluated',
        'Attained %',
        'NBA Level (0-3)'
      ];
      const csvRows = assessments.map((a) => {
        const list = map.get(String(a._id)) || [];
        const targetMarks = (a.coAttainmentTargetPct / 100) * a.maxMarks;
        const attained = list.filter((e) => !e.absentFlag && e.marks >= targetMarks).length;
        const pct = list.length > 0 ? Number(((attained / list.length) * 100).toFixed(1)) : 0;
        return [
          a.subjectId?.subjectCode || '',
          a.title,
          a.type,
          a.dateString,
          (a.courseOutcomes || []).join('; '),
          (a.programOutcomes || []).join('; '),
          `${a.coAttainmentTargetPct}%`,
          list.length,
          `${pct}%`,
          computeCoAttainmentLevel(pct)
        ];
      });

      const csv = toCsv(headers, csvRows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="co-po-nba-naac-report.csv"');
      return res.status(200).send(csv);
    }

    // Marks CSV export (by assessmentId or all assessments in campus)
    const entryFilter = {};
    if (req.user.campusId) entryFilter.$or = [{ campusId: req.user.campusId }, { campusId: null }];
    if (req.query.assessmentId) {
      if (!isValidObjectId(String(req.query.assessmentId))) {
        return next(AppError.badRequest('Invalid assessmentId.'));
      }
      entryFilter.assessmentId = req.query.assessmentId;
    }

    const entries = await MarkEntry.find(entryFilter)
      .populate('studentId', 'usn name department semester section')
      .populate('assessmentId', 'title type maxMarks weight dateString locked')
      .populate('subjectId', 'subjectCode subjectName')
      .sort({ createdAt: -1 })
      .lean();

    const headers = [
      'USN',
      'Student Name',
      'Subject Code',
      'Assessment',
      'Type',
      'Marks',
      'Max Marks',
      'Absent',
      'Remarks',
      'Locked'
    ];
    const csvRows = entries.map((e) => [
      e.studentId?.usn || '',
      e.studentId?.name || '',
      e.subjectId?.subjectCode || '',
      e.assessmentId?.title || '',
      e.assessmentId?.type || '',
      e.absentFlag ? 0 : e.marks,
      e.assessmentId?.maxMarks || '',
      e.absentFlag ? 'Yes' : 'No',
      e.remarks || '',
      e.assessmentId?.locked ? 'Locked' : 'Open'
    ]);

    const csv = toCsv(headers, csvRows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="assessment-marks-export.csv"');
    res.status(200).send(csv);
  } catch (err) {
    next(err);
  }
};
