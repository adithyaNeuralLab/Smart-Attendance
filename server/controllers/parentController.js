const User = require('../models/User');
const Student = require('../models/Student');
const AttendanceRecord = require('../models/AttendanceRecord');
const LeaveRequest = require('../models/LeaveRequest');
const NotificationLog = require('../models/NotificationLog');
const AcademicEvent = require('../models/AcademicEvent');
const { calculatePercentage, getAttendanceStatus } = require('../utils/attendanceMath');
const { predictStudentTrajectory } = require('../utils/predictionEngine');

// Parent / Guardian Portal Dashboard
exports.getParentDashboard = async (req, res, next) => {
  try {
    const parent = await User.findById(req.user._id).lean();
    let linkedIds = parent?.linkedStudents || [];

    // Also match any student whose parentEmail equals parent's email
    const matchedByEmail = await Student.find({
      $or: [{ _id: { $in: linkedIds } }, { parentEmail: parent.email }]
    })
      .select('-passwordHash')
      .lean();

    const wards = [];
    for (const st of matchedByEmail) {
      const records = await AttendanceRecord.find({ studentId: st._id })
        .populate('subjectId', 'subjectCode subjectName')
        .sort({ date: 1 })
        .lean();

      let present = 0;
      let absent = 0;
      let leave = 0;
      const monthlyMap = new Map();

      for (const r of records) {
        if (r.status === 'Present') present++;
        else if (r.status === 'Absent') absent++;
        else leave++;

        const monthKey = (r.dateString || '').slice(0, 7) || 'Unknown';
        if (!monthlyMap.has(monthKey)) monthlyMap.set(monthKey, { present: 0, absent: 0, leave: 0 });
        const m = monthlyMap.get(monthKey);
        if (r.status === 'Present') m.present++;
        else if (r.status === 'Absent') m.absent++;
        else m.leave++;
      }

      const pct = calculatePercentage(present, absent);
      const prediction = predictStudentTrajectory(records, st.internalScore ?? 78, 75);
      const leaves = await LeaveRequest.find({ studentId: st._id })
        .populate('subjectId', 'subjectCode subjectName')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();

      const absenceAlerts = await NotificationLog.find({
        recipientId: st._id,
        category: { $in: ['Absence', 'LowAttendance'] }
      })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();

      const monthlySummary = Array.from(monthlyMap.entries()).map(([month, v]) => ({
        month,
        present: v.present,
        absent: v.absent,
        leave: v.leave,
        percentage: calculatePercentage(v.present, v.absent)
      }));

      wards.push({
        student: st,
        summary: {
          present,
          absent,
          leave,
          overallPercentage: pct,
          status: getAttendanceStatus(pct),
          prediction
        },
        monthlySummary,
        recentRecords: [...records].reverse().slice(0, 15),
        leaves,
        absenceAlerts
      });
    }

    const calendarEvents = await AcademicEvent.find().sort({ startDate: 1 }).limit(15).lean();

    res.status(200).json({
      success: true,
      parent: { name: parent.name, email: parent.email, phone: parent.phone },
      wards,
      calendarEvents
    });
  } catch (err) {
    next(err);
  }
};
