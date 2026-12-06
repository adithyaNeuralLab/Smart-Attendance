const mongoose = require('mongoose');
const Student = require('../models/Student');
const Teacher = require('../models/Teacher');
const Subject = require('../models/Subject');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const LeaveRequest = require('../models/LeaveRequest');
const { escapeRegex, isValidObjectId, isValidDateString } = require('../middleware/validate');
const {
  calculatePercentage,
  getAttendanceStatus,
  calculateConsecutiveAbsences
} = require('../utils/attendanceMath');

// @desc    Get dashboard metrics and chart datasets
// @route   GET /api/analytics/dashboard
// @access  Private (Teacher or Admin)
exports.getDashboardData = async (req, res, next) => {
  try {
    const [
      totalStudents,
      totalTeachers,
      totalSubjects,
      totalSessions,
      totalAttendanceRecords,
      pendingLeavesCount
    ] = await Promise.all([
      Student.countDocuments(),
      Teacher.countDocuments(),
      Subject.countDocuments(),
      AttendanceSession.countDocuments(),
      AttendanceRecord.countDocuments(),
      LeaveRequest.countDocuments({ status: 'Pending' })
    ]);

    const studentAggregates = await AttendanceRecord.aggregate([
      {
        $group: {
          _id: '$studentId',
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
          leave: { $sum: { $cond: [{ $eq: ['$status', 'Leave'] }, 1, 0] } }
        }
      }
    ]);

    let below50 = 0;
    let between50And74 = 0;
    let between75And89 = 0;
    let above90 = 0;
    let sumPercentages = 0;
    let countedStudents = 0;

    studentAggregates.forEach((item) => {
      const eligible = item.present + item.absent;
      if (eligible > 0) {
        const pct = calculatePercentage(item.present, item.absent);
        sumPercentages += pct;
        countedStudents++;

        if (pct < 50) below50++;
        else if (pct < 75) between50And74++;
        else if (pct < 90) between75And89++;
        else above90++;
      }
    });

    const lowAttendanceCount = below50 + between50And74;
    const avgAttendancePercentage =
      countedStudents > 0 ? Number((sumPercentages / countedStudents).toFixed(1)) : 0;

    const dailyDataDesc = await AttendanceSession.aggregate([
      {
        $group: {
          _id: '$dateString',
          date: { $first: '$date' },
          present: { $sum: '$presentCount' },
          absent: { $sum: '$absentCount' },
          leave: { $sum: '$leaveCount' }
        }
      },
      { $sort: { _id: -1 } },
      { $limit: 14 }
    ]);
    const dailyData = dailyDataDesc.reverse();

    const dailyChart = {
      labels: dailyData.map((d) => d._id),
      present: dailyData.map((d) => d.present),
      absent: dailyData.map((d) => d.absent),
      leave: dailyData.map((d) => d.leave)
    };

    const subjectStats = await AttendanceRecord.aggregate([
      {
        $group: {
          _id: '$subjectId',
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } }
        }
      },
      {
        $lookup: {
          from: 'subjects',
          localField: '_id',
          foreignField: '_id',
          as: 'subject'
        }
      },
      { $unwind: '$subject' },
      {
        $project: {
          subjectName: '$subject.subjectName',
          subjectCode: '$subject.subjectCode',
          present: 1,
          absent: 1
        }
      },
      { $sort: { subjectCode: 1 } }
    ]);

    const subjectWiseChart = {
      labels: subjectStats.map((s) => `${s.subjectCode} (${s.subjectName})`),
      percentages: subjectStats.map((s) => calculatePercentage(s.present, s.absent))
    };

    const distributionChart = {
      labels: ['Below 50%', '50% - 74%', '75% - 89%', '90% - 100%'],
      data: [below50, between50And74, between75And89, above90]
    };

    const monthlyStats = await AttendanceRecord.aggregate([
      {
        $group: {
          _id: {
            year: { $year: '$date' },
            month: { $month: '$date' }
          },
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } }
        }
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]);

    const monthNames = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
    ];

    const monthlyTrendChart = {
      labels: monthlyStats.map((m) => `${monthNames[m._id.month - 1]} ${m._id.year}`),
      percentages: monthlyStats.map((m) => calculatePercentage(m.present, m.absent))
    };

    const recentSessions = await AttendanceSession.find()
      .populate('subjectId', 'subjectName subjectCode')
      .populate('markedBy', 'name')
      .sort({ date: -1 })
      .limit(5);

    res.status(200).json({
      success: true,
      stats: {
        totalStudents,
        totalTeachers,
        totalSubjects,
        totalSessions,
        totalAttendanceRecords,
        avgAttendancePercentage,
        lowAttendanceCount,
        pendingLeavesCount
      },
      charts: {
        dailyChart,
        subjectWiseChart,
        distributionChart,
        monthlyTrendChart
      },
      recentSessions
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get detailed attendance analytics for all students with filtering
// @route   GET /api/analytics/students
// @access  Private (Teacher or Admin)
exports.getStudentAnalytics = async (req, res, next) => {
  try {
    const { department, semester, section, subjectId, startDate, endDate, search, status } =
      req.query;

    const studentFilter = {};
    if (department && typeof department === 'string') studentFilter.department = department.trim();
    if (semester !== undefined && semester !== '' && !Number.isNaN(Number(semester))) {
      studentFilter.semester = Number(semester);
    }
    if (section && typeof section === 'string') studentFilter.section = section.trim().toUpperCase();
    if (search && typeof search === 'string' && search.trim()) {
      const reg = new RegExp(escapeRegex(search.trim().slice(0, 80)), 'i');
      studentFilter.$or = [{ name: reg }, { usn: reg }, { email: reg }];
    }

    const students = await Student.find(studentFilter).select('-passwordHash').sort({ usn: 1 });
    const studentIds = students.map((s) => s._id);

    const recordMatch = { studentId: { $in: studentIds } };
    if (subjectId) {
      if (!isValidObjectId(String(subjectId))) {
        return res.status(400).json({ success: false, message: 'Invalid subjectId parameter.' });
      }
      recordMatch.subjectId = new mongoose.Types.ObjectId(String(subjectId));
    }

    if (startDate || endDate) {
      recordMatch.dateString = {};
      if (startDate && isValidDateString(String(startDate))) {
        recordMatch.dateString.$gte = String(startDate).trim();
      }
      if (endDate && isValidDateString(String(endDate))) {
        recordMatch.dateString.$lte = String(endDate).trim();
      }
      if (Object.keys(recordMatch.dateString).length === 0) {
        delete recordMatch.dateString;
      }
    }

    const recordAggregates = await AttendanceRecord.aggregate([
      { $match: recordMatch },
      {
        $group: {
          _id: '$studentId',
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
          leave: { $sum: { $cond: [{ $eq: ['$status', 'Leave'] }, 1, 0] } }
        }
      }
    ]);

    const recordsMap = {};
    recordAggregates.forEach((r) => {
      recordsMap[r._id.toString()] = r;
    });

    let results = students.map((student) => {
      const r = recordsMap[student._id.toString()] || { present: 0, absent: 0, leave: 0 };
      const eligible = r.present + r.absent;
      const percentage = calculatePercentage(r.present, r.absent);
      const statusCategory = getAttendanceStatus(percentage);

      return {
        _id: student._id,
        name: student.name,
        usn: student.usn,
        email: student.email,
        phone: student.phone,
        department: student.department,
        semester: student.semester,
        section: student.section,
        totalEligible: eligible,
        classesAttended: r.present,
        classesAbsent: r.absent,
        approvedLeaveCount: r.leave,
        attendancePercentage: percentage,
        status: statusCategory
      };
    });

    if (status && typeof status === 'string') {
      results = results.filter((item) => item.status.toLowerCase() === status.trim().toLowerCase());
    }

    res.status(200).json({
      success: true,
      count: results.length,
      data: results
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get low attendance alerts (< 75% attendance)
// @route   GET /api/analytics/low-attendance
// @access  Private (Teacher or Admin)
exports.getLowAttendanceAlerts = async (req, res, next) => {
  try {
    const { department, semester, section, subjectId } = req.query;

    const studentFilter = {};
    if (department && typeof department === 'string') studentFilter.department = department.trim();
    if (semester !== undefined && semester !== '' && !Number.isNaN(Number(semester))) {
      studentFilter.semester = Number(semester);
    }
    if (section && typeof section === 'string') studentFilter.section = section.trim().toUpperCase();

    const students = await Student.find(studentFilter).select('-passwordHash').sort({ usn: 1 });
    const studentIds = students.map((s) => s._id);

    const recordMatch = { studentId: { $in: studentIds } };
    if (subjectId) {
      if (!isValidObjectId(String(subjectId))) {
        return res.status(400).json({ success: false, message: 'Invalid subjectId parameter.' });
      }
      recordMatch.subjectId = new mongoose.Types.ObjectId(String(subjectId));
    }

    const recordAggregates = await AttendanceRecord.aggregate([
      { $match: recordMatch },
      {
        $group: {
          _id: '$studentId',
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
          leave: { $sum: { $cond: [{ $eq: ['$status', 'Leave'] }, 1, 0] } }
        }
      }
    ]);

    const recordsMap = {};
    recordAggregates.forEach((r) => {
      recordsMap[r._id.toString()] = r;
    });

    const recentRecordsByStudent = await AttendanceRecord.find(recordMatch)
      .sort({ date: -1 })
      .select('studentId status date');

    const groupedRecords = {};
    recentRecordsByStudent.forEach((rec) => {
      const sId = rec.studentId.toString();
      if (!groupedRecords[sId]) groupedRecords[sId] = [];
      groupedRecords[sId].push(rec);
    });

    const lowAttendanceStudents = [];

    students.forEach((student) => {
      const r = recordsMap[student._id.toString()] || { present: 0, absent: 0, leave: 0 };
      const eligible = r.present + r.absent;
      const percentage = calculatePercentage(r.present, r.absent);

      if (percentage < 75 && eligible > 0) {
        const consecutiveAbsences = calculateConsecutiveAbsences(groupedRecords[student._id.toString()] || []);

        lowAttendanceStudents.push({
          _id: student._id,
          name: student.name,
          usn: student.usn,
          email: student.email,
          phone: student.phone,
          department: student.department,
          semester: student.semester,
          section: student.section,
          totalEligible: eligible,
          classesAttended: r.present,
          classesAbsent: r.absent,
          approvedLeaveCount: r.leave,
          attendancePercentage: percentage,
          consecutiveAbsences,
          badgeColor: percentage < 50 ? 'danger' : 'warning',
          status: 'Low Attendance'
        });
      }
    });

    lowAttendanceStudents.sort((a, b) => a.attendancePercentage - b.attendancePercentage);

    res.status(200).json({
      success: true,
      count: lowAttendanceStudents.length,
      data: lowAttendanceStudents
    });
  } catch (err) {
    next(err);
  }
};
