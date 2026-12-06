const express = require('express');
const router = express.Router();
const {
  getSubjects,
  getSubjectById,
  getSubjectStudents,
  createSubject,
  updateSubject,
  deleteSubject
} = require('../controllers/subjectController');
const { protect, requireAdmin, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

router.use(protect);

router.route('/')
  .get(requireTeacherOrAdmin, getSubjects)
  .post(requireAdmin, createSubject);

router.route('/:id')
  .all(validateObjectIdParam('id'))
  .get(requireTeacherOrAdmin, getSubjectById)
  .put(requireAdmin, updateSubject)
  .delete(requireAdmin, deleteSubject);

router.get('/:id/students', validateObjectIdParam('id'), requireTeacherOrAdmin, getSubjectStudents);

module.exports = router;
