const Teacher = require('../models/Teacher');
const User = require('../models/User');
const Subject = require('../models/Subject');
const { escapeRegex, asCleanString, validatePassword, isValidObjectId } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');

// @desc    Get all teachers with populated assigned subjects
// @route   GET /api/teachers
// @access  Private (Admin only)
exports.getTeachers = async (req, res, next) => {
  try {
    const { search, department } = req.query;
    const query = {};

    if (search && typeof search === 'string' && search.trim()) {
      const safePattern = escapeRegex(search.trim().slice(0, 80));
      const searchRegex = new RegExp(safePattern, 'i');
      query.$or = [{ name: searchRegex }, { email: searchRegex }];
    }

    if (department && typeof department === 'string') query.department = department.trim();

    const teachers = await Teacher.find(query)
      .populate('assignedSubjects', 'subjectName subjectCode department semester section')
      .sort({ name: 1 });

    res.status(200).json({
      success: true,
      count: teachers.length,
      data: teachers
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get single teacher by ID
// @route   GET /api/teachers/:id
// @access  Private (Admin only)
exports.getTeacherById = async (req, res, next) => {
  try {
    const teacher = await Teacher.findById(req.params.id).populate('assignedSubjects');
    if (!teacher) {
      return res.status(404).json({
        success: false,
        message: 'Teacher not found'
      });
    }

    res.status(200).json({
      success: true,
      data: teacher
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Create teacher (and associated User login account)
// @route   POST /api/teachers
// @access  Private (Admin only)
exports.createTeacher = async (req, res, next) => {
  try {
    const name = asCleanString(req.body.name, 100);
    const email = asCleanString(req.body.email, 150).toLowerCase();
    const department = asCleanString(req.body.department, 100);
    const phone = asCleanString(req.body.phone, 25);
    const password = req.body.password;
    const assignedSubjects = Array.isArray(req.body.assignedSubjects)
      ? req.body.assignedSubjects.filter((id) => isValidObjectId(String(id)))
      : [];

    if (!name || !email || !department) {
      return res.status(400).json({
        success: false,
        message: 'Please provide name, email, and department.'
      });
    }

    const existing = await Teacher.findOne({ email });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: `Teacher with email '${email}' already exists.`
      });
    }

    let user = await User.findOne({ email });
    if (!user && password) {
      const pwdErr = validatePassword(password, 6);
      if (pwdErr) return res.status(400).json({ success: false, message: pwdErr });

      const passwordHash = await User.hashPassword(password);
      user = await User.create({
        name,
        email,
        passwordHash,
        role: 'teacher',
        department
      });
    }

    const teacher = await Teacher.create({
      name,
      email,
      department,
      assignedSubjects,
      phone,
      userId: user ? user._id : undefined
    });

    if (assignedSubjects.length > 0) {
      await Subject.updateMany(
        { _id: { $in: assignedSubjects } },
        { $set: { teacherId: teacher._id } }
      );
    }

    await recordAudit({
      req,
      action: 'TEACHER_CREATED',
      targetType: 'Teacher',
      targetId: teacher._id,
      details: `Created teacher ${teacher.name} (${teacher.email})`
    });

    const populated = await Teacher.findById(teacher._id).populate('assignedSubjects');

    res.status(201).json({
      success: true,
      message: 'Teacher created successfully',
      data: populated
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Update teacher
// @route   PUT /api/teachers/:id
// @access  Private (Admin only)
exports.updateTeacher = async (req, res, next) => {
  try {
    const { name, email, department, assignedSubjects, phone, password } = req.body;

    const teacher = await Teacher.findById(req.params.id);
    if (!teacher) {
      return res.status(404).json({
        success: false,
        message: 'Teacher not found'
      });
    }

    if (email && asCleanString(email, 150).toLowerCase() !== teacher.email) {
      const cleanEmail = asCleanString(email, 150).toLowerCase();
      const existing = await Teacher.findOne({ email: cleanEmail });
      if (existing) {
        return res.status(400).json({
          success: false,
          message: `Email '${cleanEmail}' is already in use by another teacher.`
        });
      }
      teacher.email = cleanEmail;
    }

    if (name) teacher.name = asCleanString(name, 100);
    if (department) teacher.department = asCleanString(department, 100);
    if (phone !== undefined) teacher.phone = asCleanString(phone, 25);

    if (assignedSubjects !== undefined && Array.isArray(assignedSubjects)) {
      const validIds = assignedSubjects.filter((id) => isValidObjectId(String(id)));
      await Subject.updateMany(
        { teacherId: teacher._id, _id: { $nin: validIds } },
        { $set: { teacherId: null } }
      );
      if (validIds.length > 0) {
        await Subject.updateMany(
          { _id: { $in: validIds } },
          { $set: { teacherId: teacher._id } }
        );
      }
      teacher.assignedSubjects = validIds;
    }

    await teacher.save();

    if (teacher.userId) {
      const user = await User.findById(teacher.userId);
      if (user) {
        if (password) {
          const pwdErr = validatePassword(password, 6);
          if (pwdErr) return res.status(400).json({ success: false, message: pwdErr });
          user.passwordHash = await User.hashPassword(password);
        }
        if (name) user.name = teacher.name;
        if (teacher.email) user.email = teacher.email;
        if (department) user.department = teacher.department;
        await user.save();
      }
    }

    await recordAudit({
      req,
      action: 'TEACHER_UPDATED',
      targetType: 'Teacher',
      targetId: teacher._id,
      details: `Updated teacher ${teacher.name} (${teacher.email})`
    });

    const updated = await Teacher.findById(teacher._id).populate('assignedSubjects');

    res.status(200).json({
      success: true,
      message: 'Teacher updated successfully',
      data: updated
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Delete teacher
// @route   DELETE /api/teachers/:id
// @access  Private (Admin only)
exports.deleteTeacher = async (req, res, next) => {
  try {
    const teacher = await Teacher.findById(req.params.id);
    if (!teacher) {
      return res.status(404).json({
        success: false,
        message: 'Teacher not found'
      });
    }

    await Subject.updateMany({ teacherId: teacher._id }, { $set: { teacherId: null } });

    if (teacher.userId) {
      await User.findByIdAndDelete(teacher.userId);
    }

    await Teacher.findByIdAndDelete(teacher._id);

    await recordAudit({
      req,
      action: 'TEACHER_DELETED',
      targetType: 'Teacher',
      targetId: teacher._id,
      details: `Deleted teacher ${teacher.name} (${teacher.email})`
    });

    res.status(200).json({
      success: true,
      message: `Teacher '${teacher.name}' removed successfully.`
    });
  } catch (err) {
    next(err);
  }
};
