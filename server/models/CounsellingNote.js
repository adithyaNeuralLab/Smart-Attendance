const mongoose = require('mongoose');

const counsellingNoteSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    authorName: { type: String, required: true, trim: true },
    authorRole: { type: String, required: true, trim: true },
    category: {
      type: String,
      enum: ['Counselling', 'Feedback', 'FollowUp', 'ParentContact'],
      default: 'Counselling'
    },
    notes: { type: String, required: true, trim: true, maxlength: 1000 },
    commitment: { type: String, trim: true, maxlength: 500, default: '' },
    followUpDate: { type: String, default: '' },
    resolved: { type: Boolean, default: false }
  },
  { timestamps: true }
);

module.exports = mongoose.model('CounsellingNote', counsellingNoteSchema);
