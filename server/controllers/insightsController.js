const Student = require('../models/Student');
const Teacher = require('../models/Teacher');
const Subject = require('../models/Subject');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const LeaveRequest = require('../models/LeaveRequest');
const CounsellingNote = require('../models/CounsellingNote');
const ArchivedRecord = require('../models/ArchivedRecord');
const MarkEntry = require('../models/MarkEntry');
const MlModelVersion = require('../models/MlModelVersion');
const { calculatePercentage } = require('../utils/attendanceMath');
const {
  predictStudentTrajectory,
  detectAttendanceAnomalies
} = require('../utils/predictionEngine');
const { predictDefaulterProbability } = require('../utils/logisticRegression');
const { computeAssessmentTrend } = require('../utils/marksMath');
const { resolveEligibilityThreshold } = require('../services/eligibilityService');
const { asCleanString, isValidObjectId } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');

// 1. AI Attendance Prediction & Defaulter Forecast
exports.getAiPredictions = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.department) filter.department = String(req.query.department).trim();
    if (req.query.semester) filter.semester = Number(req.query.semester);
    if (req.query.section) filter.section = String(req.query.section).trim().toUpperCase();

    const students = await Student.find(filter).select('-passwordHash').sort({ usn: 1 });
    const studentIds = students.map((s) => s._id);
    const activeModelFilter = req.user?.campusId
      ? { isActive: true, $or: [{ campusId: req.user.campusId }, { campusId: null }] }
      : { isActive: true };
    const [records, markEntries, activeMlModel] = await Promise.all([
      AttendanceRecord.find({ studentId: { $in: studentIds } })
        .sort({ date: 1 })
        .lean(),
      MarkEntry.find({ studentId: { $in: studentIds } })
        .populate('assessmentId', 'maxMarks dateString')
        .sort({ createdAt: 1 })
        .lean(),
      MlModelVersion.findOne(activeModelFilter).sort({ createdAt: -1 }).lean()
    ]);

    const recordsByStudent = new Map();
    for (const r of records) {
      const k = String(r.studentId);
      if (!recordsByStudent.has(k)) recordsByStudent.set(k, []);
      recordsByStudent.get(k).push(r);
    }

    const marksByStudent = new Map();
    for (const m of markEntries) {
      if (!m.assessmentId) continue;
      const k = String(m.studentId);
      if (!marksByStudent.has(k)) marksByStudent.set(k, []);
      const maxM = Math.max(1, Number(m.assessmentId.maxMarks) || 100);
      const pct = m.absentFlag ? 0 : (Number(m.marks) / maxM) * 100;
      marksByStudent.get(k).push({ percentage: pct, dateString: m.assessmentId.dateString || '' });
    }

    const predictions = [];
    for (const st of students) {
      const thresholdPct = await resolveEligibilityThreshold({
        campusId: st.campusId,
        department: st.department,
        semester: st.semester
      });
      const stRecords = recordsByStudent.get(String(st._id)) || [];
      const stMarks = (marksByStudent.get(String(st._id)) || []).sort((a, b) =>
        a.dateString.localeCompare(b.dateString)
      );
      const assessmentTrend = computeAssessmentTrend(stMarks);
      const pred = predictStudentTrajectory(
        stRecords,
        st.internalScore ?? 78,
        thresholdPct,
        15,
        assessmentTrend
      );

      const mlDefaulterProbability = activeMlModel
        ? predictDefaulterProbability(
            {
              currentPercentage: pred.currentPercentage,
              recentWindowPercentage: pred.recentWindowPercentage,
              consecutiveAbsences: pred.consecutiveAbsences,
              internalScore: pred.internalScore,
              assessmentDeltaPct: pred.assessmentTrend?.deltaPct || 0,
              thresholdPercentage: thresholdPct
            },
            activeMlModel
          )
        : null;

      predictions.push({
        studentId: st._id,
        usn: st.usn,
        name: st.name,
        department: st.department,
        semester: st.semester,
        section: st.section,
        thresholdPercentage: thresholdPct,
        mlModelVersion: activeMlModel ? activeMlModel.version : null,
        mlDefaulterProbability,
        ...pred
      });
    }

    predictions.sort((a, b) => b.riskScore - a.riskScore);

    const summary = {
      totalEvaluated: predictions.length,
      criticalCount: predictions.filter((p) => p.riskCategory === 'Critical Risk').length,
      highRiskCount: predictions.filter((p) => p.riskCategory === 'High Risk').length,
      watchlistCount: predictions.filter((p) => p.riskCategory === 'Watchlist').length,
      safeCount: predictions.filter((p) => p.riskCategory === 'Low Risk').length,
      predictedDefaulters: predictions.filter((p) => !p.willMeetThreshold).length
    };

    res.status(200).json({ success: true, summary, data: predictions });
  } catch (err) {
    next(err);
  }
};

// 2. Attendance Pattern & Anomaly Detection
exports.getAnomalies = async (req, res, next) => {
  try {
    const [students, records, sessions] = await Promise.all([
      Student.find().select('usn name department semester section').lean(),
      AttendanceRecord.find().sort({ date: 1 }).lean(),
      AttendanceSession.find().populate('subjectId', 'subjectCode subjectName').lean()
    ]);

    const anomalies = detectAttendanceAnomalies({ students, records, sessions });
    res.status(200).json({ success: true, count: anomalies.length, data: anomalies });
  } catch (err) {
    next(err);
  }
};

// 3. Student Engagement, Academic Risk & Counselling Notes
exports.getEngagementRisk = async (req, res, next) => {
  try {
    const [students, records, leaves, notes] = await Promise.all([
      Student.find().select('-passwordHash').sort({ usn: 1 }).lean(),
      AttendanceRecord.find().sort({ date: 1 }).lean(),
      LeaveRequest.find({ status: 'Approved' }).lean(),
      CounsellingNote.find().sort({ createdAt: -1 }).lean()
    ]);

    const recMap = new Map();
    records.forEach((r) => {
      const k = String(r.studentId);
      if (!recMap.has(k)) recMap.set(k, []);
      recMap.get(k).push(r);
    });

    const leaveCountMap = new Map();
    leaves.forEach((l) => {
      const k = String(l.studentId);
      leaveCountMap.set(k, (leaveCountMap.get(k) || 0) + 1);
    });

    const notesMap = new Map();
    notes.forEach((n) => {
      const k = String(n.studentId);
      if (!notesMap.has(k)) notesMap.set(k, []);
      notesMap.get(k).push(n);
    });

    const engagementList = [];
    for (const st of students) {
      const stRecs = recMap.get(String(st._id)) || [];
      const pred = predictStudentTrajectory(stRecs, st.internalScore ?? 78, 75);
      const stNotes = notesMap.get(String(st._id)) || [];

      engagementList.push({
        studentId: st._id,
        usn: st.usn,
        name: st.name,
        department: st.department,
        semester: st.semester,
        section: st.section,
        internalScore: st.internalScore ?? 78,
        attendancePercentage: pred.currentPercentage,
        projectedPercentage: pred.projectedEndPercentage,
        consecutiveAbsences: pred.consecutiveAbsences,
        approvedLeavesCount: leaveCountMap.get(String(st._id)) || 0,
        riskScore: pred.riskScore,
        riskCategory: pred.riskCategory,
        counsellingNotesCount: stNotes.length,
        latestNote: stNotes[0] || null
      });
    }

    engagementList.sort((a, b) => b.riskScore - a.riskScore);
    res.status(200).json({ success: true, data: engagementList });
  } catch (err) {
    next(err);
  }
};

exports.addCounsellingNote = async (req, res, next) => {
  try {
    const {
      studentId,
      category = 'Counselling',
      notes,
      commitment = '',
      followUpDate = ''
    } = req.body;
    if (!isValidObjectId(String(studentId)) || !notes || String(notes).trim().length < 4) {
      return res
        .status(400)
        .json({ success: false, message: 'Valid studentId and counselling notes are required.' });
    }

    const note = await CounsellingNote.create({
      studentId,
      authorId: req.user._id,
      authorName: req.user.name,
      authorRole: req.user.role,
      category,
      notes: asCleanString(notes, 1000),
      commitment: asCleanString(commitment, 500),
      followUpDate: asCleanString(followUpDate, 20)
    });

    await recordAudit({
      req,
      action: 'COUNSELLING_NOTE_ADDED',
      targetType: 'Student',
      targetId: studentId,
      details: `${req.user.name} logged ${category} note`
    });

    res
      .status(201)
      .json({ success: true, message: 'Counselling / feedback note recorded.', data: note });
  } catch (err) {
    next(err);
  }
};

exports.getStudentCounsellingNotes = async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.studentId)) {
      return res.status(400).json({ success: false, message: 'Invalid studentId.' });
    }
    const notes = await CounsellingNote.find({ studentId: req.params.studentId }).sort({
      createdAt: -1
    });
    res.status(200).json({ success: true, data: notes });
  } catch (err) {
    next(err);
  }
};

// 4. Comparative Analytics (Dept, Sem, Sec, Faculty, Subject & YoY)
exports.getComparativeAnalytics = async (req, res, next) => {
  try {
    const { startDate, endDate } = req.query;
    const recQuery = {};
    if (startDate || endDate) {
      recQuery.dateString = {};
      if (startDate) recQuery.dateString.$gte = String(startDate);
      if (endDate) recQuery.dateString.$lte = String(endDate);
    }

    const [records, students, subjects, teachers, sessions, archives] = await Promise.all([
      AttendanceRecord.find(recQuery).lean(),
      Student.find().select('department semester section').lean(),
      Subject.find().populate('teacherId', 'name').lean(),
      Teacher.find().lean(),
      AttendanceSession.find().lean(),
      ArchivedRecord.find().sort({ academicYear: 1 }).lean()
    ]);

    const studentMap = new Map(students.map((s) => [String(s._id), s]));
    const deptAgg = new Map();
    const semAgg = new Map();
    const secAgg = new Map();

    for (const r of records) {
      const st = studentMap.get(String(r.studentId));
      if (!st) continue;

      const addTo = (map, key) => {
        if (!map.has(key)) map.set(key, { present: 0, absent: 0, leave: 0 });
        const cur = map.get(key);
        if (r.status === 'Present') cur.present++;
        else if (r.status === 'Absent') cur.absent++;
        else cur.leave++;
      };

      addTo(deptAgg, st.department);
      addTo(semAgg, `Semester ${st.semester}`);
      addTo(secAgg, `${st.department} - Sec ${st.section}`);
    }

    const formatAgg = (map) =>
      Array.from(map.entries()).map(([label, v]) => ({
        label,
        present: v.present,
        absent: v.absent,
        leave: v.leave,
        percentage: calculatePercentage(v.present, v.absent)
      }));

    // Faculty-wise & Subject-wise from sessions
    const subjSessionMap = new Map();
    for (const s of sessions) {
      const k = String(s.subjectId);
      if (!subjSessionMap.has(k))
        subjSessionMap.set(k, { sessions: 0, present: 0, absent: 0, leave: 0 });
      const cur = subjSessionMap.get(k);
      cur.sessions++;
      cur.present += s.presentCount;
      cur.absent += s.absentCount;
      cur.leave += s.leaveCount;
    }

    const subjectWise = subjects.map((subj) => {
      const m = subjSessionMap.get(String(subj._id)) || {
        sessions: 0,
        present: 0,
        absent: 0,
        leave: 0
      };
      return {
        subjectCode: subj.subjectCode,
        subjectName: subj.subjectName,
        department: subj.department,
        teacherName: subj.teacherId ? subj.teacherId.name : 'Unassigned',
        sessions: m.sessions,
        percentage: calculatePercentage(m.present, m.absent)
      };
    });

    const facultyMap = new Map();
    for (const t of teachers) {
      facultyMap.set(String(t._id), {
        name: t.name,
        department: t.department,
        sessions: 0,
        present: 0,
        absent: 0
      });
    }
    for (const subj of subjects) {
      if (!subj.teacherId) continue;
      const f = facultyMap.get(String(subj.teacherId._id || subj.teacherId));
      const m = subjSessionMap.get(String(subj._id));
      if (f && m) {
        f.sessions += m.sessions;
        f.present += m.present;
        f.absent += m.absent;
      }
    }
    const facultyWise = Array.from(facultyMap.values()).map((f) => ({
      name: f.name,
      department: f.department,
      sessions: f.sessions,
      percentage: calculatePercentage(f.present, f.absent)
    }));

    const yoyComparison = archives.map((a) => ({
      academicYear: a.academicYear,
      department: a.department,
      semester: a.semester,
      averagePercentage: a.summaryStats?.averagePercentage || 0,
      totalStudents: a.summaryStats?.totalStudents || 0
    }));

    res.status(200).json({
      success: true,
      byDepartment: formatAgg(deptAgg),
      bySemester: formatAgg(semAgg),
      bySection: formatAgg(secAgg),
      bySubject: subjectWise,
      byFaculty: facultyWise,
      yearOverYear: yoyComparison
    });
  } catch (err) {
    next(err);
  }
};

// 5. Dedicated HoD Portal & Comprehensive Institutional Insights
exports.getHodPortalData = async (req, res, next) => {
  try {
    const department = req.query.department || req.user.department || '';
    const deptFilter = department ? { department } : {};

    const [students, teachers, subjects, sessions, pendingLeaves] = await Promise.all([
      Student.find(deptFilter).select('-passwordHash').lean(),
      Teacher.find(deptFilter).lean(),
      Subject.find(deptFilter).populate('teacherId', 'name').lean(),
      AttendanceSession.find(deptFilter)
        .populate('subjectId', 'subjectCode subjectName')
        .populate('markedBy', 'name')
        .sort({ dateString: -1 })
        .limit(30)
        .lean(),
      LeaveRequest.find({ status: 'Pending' })
        .populate('studentId', 'name usn department semester section')
        .sort({ createdAt: -1 })
        .lean()
    ]);

    const deptPendingLeaves = department
      ? pendingLeaves.filter((l) => l.studentId && l.studentId.department === department)
      : pendingLeaves;

    const unsignedRegisters = sessions.filter((s) => !s.signedByHod || !s.signedByHod.signedAt);

    res.status(200).json({
      success: true,
      department: department || 'All Departments',
      metrics: {
        totalStudents: students.length,
        totalFaculty: teachers.length,
        totalSubjects: subjects.length,
        recentSessionsCount: sessions.length,
        unsignedRegistersCount: unsignedRegisters.length,
        pendingLeavesCount: deptPendingLeaves.length
      },
      sessions,
      unsignedRegisters,
      pendingLeaves: deptPendingLeaves
    });
  } catch (err) {
    next(err);
  }
};

exports.getInstitutionalInsights = async (req, res, next) => {
  try {
    const [students, teachers, subjects, sessions, records, leaves, anomalies] = await Promise.all([
      Student.find().select('-passwordHash').lean(),
      Teacher.find().lean(),
      Subject.find().lean(),
      AttendanceSession.find().populate('subjectId', 'subjectCode subjectName').lean(),
      AttendanceRecord.find().sort({ date: 1 }).lean(),
      LeaveRequest.find().lean(),
      Promise.resolve([])
    ]);

    let present = 0;
    let absent = 0;
    let leave = 0;
    const recMap = new Map();
    for (const r of records) {
      if (r.status === 'Present') present++;
      else if (r.status === 'Absent') absent++;
      else leave++;
      const k = String(r.studentId);
      if (!recMap.has(k)) recMap.set(k, []);
      recMap.get(k).push(r);
    }

    let criticalRisk = 0;
    let highRisk = 0;
    for (const st of students) {
      const pred = predictStudentTrajectory(
        recMap.get(String(st._id)) || [],
        st.internalScore ?? 78,
        75
      );
      if (pred.riskCategory === 'Critical Risk') criticalRisk++;
      else if (pred.riskCategory === 'High Risk') highRisk++;
    }

    const detectedAnomalies = detectAttendanceAnomalies({ students, records, sessions });

    res.status(200).json({
      success: true,
      overview: {
        totalStudents: students.length,
        totalFaculty: teachers.length,
        totalSubjects: subjects.length,
        totalSessions: sessions.length,
        overallAttendancePct: calculatePercentage(present, absent),
        criticalRiskStudents: criticalRisk,
        highRiskStudents: highRisk,
        pendingLeaves: leaves.filter((l) => l.status === 'Pending').length,
        approvedLeaves: leaves.filter((l) => l.status === 'Approved').length,
        signedRegisters: sessions.filter(
          (s) => s.signedByHod?.signedAt || s.signedByFaculty?.signedAt
        ).length,
        anomaliesCount: detectedAnomalies.length
      },
      anomalies: detectedAnomalies.slice(0, 10)
    });
  } catch (err) {
    next(err);
  }
};
