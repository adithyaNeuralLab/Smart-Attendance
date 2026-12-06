const mongoose = require('mongoose');

const subjectSchema = new mongoose.Schema(
  {
    subjectName: { type: String, required: [true, 'Subject name is required'], trim: true, maxlength: 120 },
    subjectCode: { type: String, required: [true, 'Subject code is required'], unique: true, trim: true, uppercase: true, maxlength: 20 },
    department: { type: String, required: [true, 'Department is required'], trim: true },
    semester: { type: Number, required: [true, 'Semester is required'], min: 1, max: 8 },
    section: { type: String, required: [true, 'Section is required'], trim: true, uppercase: true },
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', default: null }
  },
  { timestamps: true }
);

subjectSchema.index({ department: 1, semester: 1, section: 1 });

module.exports = mongoose.model('Subject', subjectSchema);
