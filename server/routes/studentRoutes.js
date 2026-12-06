const express = require('express');
const router = express.Router();
const {
  getStudents,
  getStudentById,
  createStudent,
  bulkCreateStudents,
  updateStudent,
  deleteStudent
} = require('../controllers/studentController');
const { protect, requireAdmin, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

router.use(protect);

router.post('/bulk', requireAdmin, bulkCreateStudents);

router.route('/')
  .get(requireTeacherOrAdmin, getStudents)
  .post(requireAdmin, createStudent);

router.route('/:id')
  .all(validateObjectIdParam('id'))
  .get(requireTeacherOrAdmin, getStudentById)
  .put(requireAdmin, updateStudent)
  .delete(requireAdmin, deleteStudent);

module.exports = router;
