const Student = require('../models/Student');
const AttendanceRecord = require('../models/AttendanceRecord');
const LeaveRequest = require('../models/LeaveRequest');
const { escapeRegex, asCleanString, validatePassword } = require('../middleware/validate');
const { calculatePercentage, getAttendanceStatus } = require('../utils/attendanceMath');
const { recordAudit } = require('../utils/auditLogger');

// @desc    Get all students with filtering, search, sorting, and bounded pagination
// @route   GET /api/students
// @access  Private (Teacher or Admin)
exports.getStudents = async (req, res, next) => {
  try {
    const {
      search,
      department,
      semester,
      section,
      page = 1,
      limit = 50,
      sortBy = 'usn',
      sortOrder = 'asc'
    } = req.query;

    const query = {};

    if (search && typeof search === 'string' && search.trim()) {
      const safePattern = escapeRegex(search.trim().slice(0, 80));
      const searchRegex = new RegExp(safePattern, 'i');
      query.$or = [{ name: searchRegex }, { usn: searchRegex }, { email: searchRegex }];
    }

    if (department && typeof department === 'string') query.department = department.trim();
    if (semester !== undefined && semester !== '' && !Number.isNaN(Number(semester))) {
      query.semester = Number(semester);
    }
    if (section && typeof section === 'string') query.section = section.trim().toUpperCase();

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const allowedSortFields = { usn: 'usn', name: 'name', semester: 'semester', department: 'department' };
    const sortField = allowedSortFields[sortBy] || 'usn';
    const sortDir = sortOrder === 'desc' ? -1 : 1;

    const total = await Student.countDocuments(query);
    const students = await Student.find(query)
      .select('-passwordHash')
      .sort({ [sortField]: sortDir })
      .skip(skip)
      .limit(limitNum);

    const studentIds = students.map((s) => s._id);
    const attendanceStats = await AttendanceRecord.aggregate([
      { $match: { studentId: { $in: studentIds } } },
      {
        $group: {
          _id: '$studentId',
          totalRecords: { $sum: 1 },
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
          leave: { $sum: { $cond: [{ $eq: ['$status', 'Leave'] }, 1, 0] } }
        }
      }
    ]);

    const statsMap = {};
    attendanceStats.forEach((stat) => {
      const eligible = stat.present + stat.absent;
      const percentage = calculatePercentage(stat.present, stat.absent);
      statsMap[stat._id.toString()] = {
        totalRecords: stat.totalRecords,
        eligibleClasses: eligible,
        present: stat.present,
        absent: stat.absent,
        leave: stat.leave,
        attendancePercentage: percentage,
        status: getAttendanceStatus(percentage)
      };
    });

    const studentsWithStats = students.map((student) => {
      const studentObj = student.toObject();
      const stats = statsMap[student._id.toString()] || {
        totalRecords: 0,
        eligibleClasses: 0,
        present: 0,
        absent: 0,
        leave: 0,
        attendancePercentage: 0,
        status: 'Low Attendance'
      };
      return {
        ...studentObj,
        stats
      };
    });

    res.status(200).json({
      success: true,
      count: studentsWithStats.length,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
      data: studentsWithStats
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get single student details with complete attendance analytics
// @route   GET /api/students/:id
// @access  Private (Teacher or Admin)
exports.getStudentById = async (req, res, next) => {
  try {
    const student = await Student.findById(req.params.id).select('-passwordHash');
    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student not found'
      });
    }

    const subjectAttendance = await AttendanceRecord.aggregate([
      { $match: { studentId: student._id } },
      {
        $group: {
          _id: '$subjectId',
          total: { $sum: 1 },
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
          leave: { $sum: { $cond: [{ $eq: ['$status', 'Leave'] }, 1, 0] } }
        }
      },
      {
        $lookup: {
          from: 'subjects',
          localField: '_id',
          foreignField: '_id',
          as: 'subjectInfo'
        }
      },
      { $unwind: '$subjectInfo' }
    ]);

    let overallPresent = 0;
    let overallAbsent = 0;
    let overallLeave = 0;

    const subjectsBreakdown = subjectAttendance.map((item) => {
      const eligible = item.present + item.absent;
      const pct = calculatePercentage(item.present, item.absent);
      overallPresent += item.present;
      overallAbsent += item.absent;
      overallLeave += item.leave;

      return {
        subjectId: item._id,
        subjectName: item.subjectInfo.subjectName,
        subjectCode: item.subjectInfo.subjectCode,
        eligibleClasses: eligible,
        present: item.present,
        absent: item.absent,
        leave: item.leave,
        percentage: pct
      };
    });

    const overallEligible = overallPresent + overallAbsent;
    const overallPercentage = calculatePercentage(overallPresent, overallAbsent);

    const recentRecords = await AttendanceRecord.find({ studentId: student._id })
      .populate('subjectId', 'subjectName subjectCode')
      .populate('sessionId', 'date dateString markedBy')
      .sort({ date: -1 })
      .limit(15);

    res.status(200).json({
      success: true,
      data: {
        ...student.toObject(),
        analytics: {
          overallEligible,
          overallPresent,
          overallAbsent,
          overallLeave,
          overallPercentage,
          status: getAttendanceStatus(overallPercentage),
          subjectsBreakdown,
          recentRecords
        }
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Create new student
// @route   POST /api/students
// @access  Private (Admin only)
exports.createStudent = async (req, res, next) => {
  try {
    const name = asCleanString(req.body.name, 100);
    const usn = asCleanString(req.body.usn, 40).toUpperCase();
    const email = asCleanString(req.body.email, 150).toLowerCase();
    const department = asCleanString(req.body.department, 100);
    const semester = Number(req.body.semester);
    const section = asCleanString(req.body.section, 5).toUpperCase();
    const phone = asCleanString(req.body.phone, 25);
    const password = req.body.password;

    if (!name || !usn || !email || !department || !semester || !section) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required fields: name, usn, email, department, semester, section.'
      });
    }

    if (password !== undefined && password !== '') {
      const pwdErr = validatePassword(password, 6);
      if (pwdErr) return res.status(400).json({ success: false, message: pwdErr });
    }

    const existingUSN = await Student.findOne({ usn });
    if (existingUSN) {
      return res.status(400).json({
        success: false,
        message: `Student with USN '${usn}' already exists.`
      });
    }

    const initialPassword = password || 'student123';
    const passwordHash = await Student.hashPassword(initialPassword);

    const student = await Student.create({
      name,
      usn,
      passwordHash,
      email,
      department,
      semester,
      section,
      phone
    });

    await recordAudit({
      req,
      action: 'STUDENT_CREATED',
      targetType: 'Student',
      targetId: student._id,
      details: `Created student ${student.name} (${student.usn})`
    });

    res.status(201).json({
      success: true,
      message: 'Student registered successfully',
      data: student
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Bulk import students (Admin only)
// @route   POST /api/students/bulk
// @access  Private (Admin only)
exports.bulkCreateStudents = async (req, res, next) => {
  try {
    const { students } = req.body;
    if (!Array.isArray(students) || students.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a non-empty array of student records.'
      });
    }
    if (students.length > 200) {
      return res.status(400).json({
        success: false,
        message: 'Bulk import is limited to 200 students per batch.'
      });
    }

    const defaultHash = await Student.hashPassword('student123');
    const created = [];
    const errors = [];

    for (let i = 0; i < students.length; i++) {
      const row = students[i] || {};
      const name = asCleanString(row.name, 100);
      const usn = asCleanString(row.usn, 40).toUpperCase();
      const email = asCleanString(row.email, 150).toLowerCase();
      const department = asCleanString(row.department, 100);
      const semester = Number(row.semester);
      const section = asCleanString(row.section, 5).toUpperCase();
      const phone = asCleanString(row.phone, 25);

      if (!name || !usn || !email || !department || Number.isNaN(semester) || !section) {
        errors.push(`Row ${i + 1}: Missing required fields.`);
        continue;
      }

      const exists = await Student.findOne({ usn });
      if (exists) {
        errors.push(`Row ${i + 1} (${usn}): USN already exists.`);
        continue;
      }

      try {
        const doc = await Student.create({
          name,
          usn,
          email,
          department,
          semester,
          section,
          phone,
          passwordHash: defaultHash
        });
        created.push(doc);
      } catch (rowErr) {
        errors.push(`Row ${i + 1} (${usn}): ${rowErr.message}`);
      }
    }

    await recordAudit({
      req,
      action: 'STUDENTS_BULK_IMPORT',
      targetType: 'Student',
      details: `Imported ${created.length} students (${errors.length} skipped)`
    });

    res.status(201).json({
      success: true,
      message: `Imported ${created.length} student(s).${errors.length ? ` ${errors.length} skipped.` : ''}`,
      importedCount: created.length,
      skippedCount: errors.length,
      errors
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Update student details
// @route   PUT /api/students/:id
// @access  Private (Admin only)
exports.updateStudent = async (req, res, next) => {
  try {
    const { name, usn, email, department, semester, section, phone, password } = req.body;

    const student = await Student.findById(req.params.id);
    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student not found'
      });
    }

    if (usn && asCleanString(usn, 40).toUpperCase() !== student.usn) {
      const cleanUSN = asCleanString(usn, 40).toUpperCase();
      const existingUSN = await Student.findOne({ usn: cleanUSN });
      if (existingUSN) {
        return res.status(400).json({
          success: false,
          message: `USN '${cleanUSN}' is already registered to another student.`
        });
      }
      student.usn = cleanUSN;
    }

    if (name) student.name = asCleanString(name, 100);
    if (email) student.email = asCleanString(email, 150).toLowerCase();
    if (department) student.department = asCleanString(department, 100);
    if (semester !== undefined) student.semester = Number(semester);
    if (section) student.section = asCleanString(section, 5).toUpperCase();
    if (phone !== undefined) student.phone = asCleanString(phone, 25);
    if (password) {
      const pwdErr = validatePassword(password, 6);
      if (pwdErr) return res.status(400).json({ success: false, message: pwdErr });
      student.passwordHash = await Student.hashPassword(password);
    }

    await student.save();

    await recordAudit({
      req,
      action: 'STUDENT_UPDATED',
      targetType: 'Student',
      targetId: student._id,
      details: `Updated student ${student.name} (${student.usn})`
    });

    res.status(200).json({
      success: true,
      message: 'Student details updated successfully',
      data: student
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Delete student & associated records
// @route   DELETE /api/students/:id
// @access  Private (Admin only)
exports.deleteStudent = async (req, res, next) => {
  try {
    const student = await Student.findById(req.params.id);
    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student not found'
      });
    }

    await AttendanceRecord.deleteMany({ studentId: student._id });
    await LeaveRequest.deleteMany({ studentId: student._id });
    await Student.findByIdAndDelete(student._id);

    await recordAudit({
      req,
      action: 'STUDENT_DELETED',
      targetType: 'Student',
      targetId: student._id,
      details: `Deleted student ${student.name} (${student.usn})`
    });

    res.status(200).json({
      success: true,
      message: `Student '${student.name}' (${student.usn}) and their attendance history deleted.`
    });
  } catch (err) {
    next(err);
  }
};
