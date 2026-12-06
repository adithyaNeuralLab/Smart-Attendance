const Subject = require('../models/Subject');
const Teacher = require('../models/Teacher');
const AttendanceSession = require('../models/AttendanceSession');
const Student = require('../models/Student');
const { asCleanString, isValidObjectId } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');

// @desc    Get all subjects with populated teacher info
// @route   GET /api/subjects
// @access  Private (Teacher or Admin)
exports.getSubjects = async (req, res, next) => {
  try {
    const { department, semester, section } = req.query;
    const query = {};

    if (department && typeof department === 'string') query.department = department.trim();
    if (semester !== undefined && semester !== '' && !Number.isNaN(Number(semester))) {
      query.semester = Number(semester);
    }
    if (section && typeof section === 'string') query.section = section.trim().toUpperCase();

    if (req.user && req.user.role === 'teacher' && req.query.mySubjects === 'true') {
      const teacher = await Teacher.findOne({ email: req.user.email });
      if (teacher) {
        query.teacherId = teacher._id;
      }
    }

    const subjects = await Subject.find(query)
      .populate('teacherId', 'name email department')
      .sort({ department: 1, semester: 1, subjectName: 1 });

    res.status(200).json({
      success: true,
      count: subjects.length,
      data: subjects
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get single subject with assigned teacher and registered students count
// @route   GET /api/subjects/:id
// @access  Private (Teacher or Admin)
exports.getSubjectById = async (req, res, next) => {
  try {
    const subject = await Subject.findById(req.params.id).populate('teacherId', 'name email department');
    if (!subject) {
      return res.status(404).json({
        success: false,
        message: 'Subject not found'
      });
    }

    const eligibleStudentsCount = await Student.countDocuments({
      department: subject.department,
      semester: subject.semester,
      section: subject.section
    });

    const sessionsCount = await AttendanceSession.countDocuments({ subjectId: subject._id });

    res.status(200).json({
      success: true,
      data: {
        ...subject.toObject(),
        eligibleStudentsCount,
        sessionsCount
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get all students enrolled for a specific subject (by dept, sem, sec)
// @route   GET /api/subjects/:id/students
// @access  Private (Teacher or Admin)
exports.getSubjectStudents = async (req, res, next) => {
  try {
    const subject = await Subject.findById(req.params.id);
    if (!subject) {
      return res.status(404).json({
        success: false,
        message: 'Subject not found'
      });
    }

    const students = await Student.find({
      department: subject.department,
      semester: subject.semester,
      section: subject.section
    })
      .select('-passwordHash')
      .sort({ usn: 1 });

    res.status(200).json({
      success: true,
      count: students.length,
      subject: {
        id: subject._id,
        name: subject.subjectName,
        code: subject.subjectCode,
        department: subject.department,
        semester: subject.semester,
        section: subject.section
      },
      data: students
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Create new subject
// @route   POST /api/subjects
// @access  Private (Admin only)
exports.createSubject = async (req, res, next) => {
  try {
    const subjectName = asCleanString(req.body.subjectName, 120);
    const subjectCode = asCleanString(req.body.subjectCode, 20).toUpperCase();
    const department = asCleanString(req.body.department, 100);
    const semester = Number(req.body.semester);
    const section = asCleanString(req.body.section, 5).toUpperCase();
    const teacherId = req.body.teacherId || null;

    if (!subjectName || !subjectCode || !department || Number.isNaN(semester) || !section) {
      return res.status(400).json({
        success: false,
        message: 'Please provide subjectName, subjectCode, department, semester, and section.'
      });
    }

    if (teacherId && !isValidObjectId(String(teacherId))) {
      return res.status(400).json({
        success: false,
        message: 'Invalid teacher identifier.'
      });
    }

    const existing = await Subject.findOne({ subjectCode });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: `Subject with code '${subjectCode}' already exists.`
      });
    }

    if (teacherId) {
      const teacherExists = await Teacher.findById(teacherId);
      if (!teacherExists) {
        return res.status(404).json({ success: false, message: 'Assigned teacher not found.' });
      }
    }

    const subject = await Subject.create({
      subjectName,
      subjectCode,
      department,
      semester,
      section,
      teacherId
    });

    if (teacherId) {
      await Teacher.findByIdAndUpdate(teacherId, {
        $addToSet: { assignedSubjects: subject._id }
      });
    }

    await recordAudit({
      req,
      action: 'SUBJECT_CREATED',
      targetType: 'Subject',
      targetId: subject._id,
      details: `Created subject ${subject.subjectCode} (${subject.subjectName})`
    });

    const populated = await Subject.findById(subject._id).populate('teacherId', 'name email');

    res.status(201).json({
      success: true,
      message: 'Subject created successfully',
      data: populated
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Update subject
// @route   PUT /api/subjects/:id
// @access  Private (Admin only)
exports.updateSubject = async (req, res, next) => {
  try {
    const { subjectName, subjectCode, department, semester, section, teacherId } = req.body;

    const subject = await Subject.findById(req.params.id);
    if (!subject) {
      return res.status(404).json({
        success: false,
        message: 'Subject not found'
      });
    }

    if (subjectCode && asCleanString(subjectCode, 20).toUpperCase() !== subject.subjectCode) {
      const cleanCode = asCleanString(subjectCode, 20).toUpperCase();
      const existing = await Subject.findOne({ subjectCode: cleanCode });
      if (existing) {
        return res.status(400).json({
          success: false,
          message: `Subject code '${cleanCode}' is already in use.`
        });
      }
      subject.subjectCode = cleanCode;
    }

    if (subjectName) subject.subjectName = asCleanString(subjectName, 120);
    if (department) subject.department = asCleanString(department, 100);
    if (semester !== undefined) subject.semester = Number(semester);
    if (section) subject.section = asCleanString(section, 5).toUpperCase();

    if (teacherId !== undefined && teacherId !== (subject.teacherId ? subject.teacherId.toString() : null)) {
      if (teacherId && !isValidObjectId(String(teacherId))) {
        return res.status(400).json({ success: false, message: 'Invalid teacher identifier.' });
      }
      if (teacherId) {
        const teacherExists = await Teacher.findById(teacherId);
        if (!teacherExists) {
          return res.status(404).json({ success: false, message: 'Assigned teacher not found.' });
        }
      }

      if (subject.teacherId) {
        await Teacher.findByIdAndUpdate(subject.teacherId, {
          $pull: { assignedSubjects: subject._id }
        });
      }
      if (teacherId) {
        await Teacher.findByIdAndUpdate(teacherId, {
          $addToSet: { assignedSubjects: subject._id }
        });
        subject.teacherId = teacherId;
      } else {
        subject.teacherId = null;
      }
    }

    await subject.save();

    await recordAudit({
      req,
      action: 'SUBJECT_UPDATED',
      targetType: 'Subject',
      targetId: subject._id,
      details: `Updated subject ${subject.subjectCode}`
    });

    const populated = await Subject.findById(subject._id).populate('teacherId', 'name email');

    res.status(200).json({
      success: true,
      message: 'Subject updated successfully',
      data: populated
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Delete subject (only if no existing attendance records exist)
// @route   DELETE /api/subjects/:id
// @access  Private (Admin only)
exports.deleteSubject = async (req, res, next) => {
  try {
    const subject = await Subject.findById(req.params.id);
    if (!subject) {
      return res.status(404).json({
        success: false,
        message: 'Subject not found'
      });
    }

    const attendanceCount = await AttendanceSession.countDocuments({ subjectId: subject._id });
    if (attendanceCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete '${subject.subjectName}'. There are ${attendanceCount} existing attendance session(s) linked to this subject.`
      });
    }

    if (subject.teacherId) {
      await Teacher.findByIdAndUpdate(subject.teacherId, {
        $pull: { assignedSubjects: subject._id }
      });
    }

    await Subject.findByIdAndDelete(subject._id);

    await recordAudit({
      req,
      action: 'SUBJECT_DELETED',
      targetType: 'Subject',
      targetId: subject._id,
      details: `Deleted subject ${subject.subjectCode}`
    });

    res.status(200).json({
      success: true,
      message: `Subject '${subject.subjectName}' deleted successfully.`
    });
  } catch (err) {
    next(err);
  }
};
