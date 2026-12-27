const mongoose = require('mongoose');

const DEFAULT_GRADE_BANDS = [
  { grade: 'O', minPercentage: 90, gradePoint: 10, description: 'Outstanding' },
  { grade: 'A+', minPercentage: 80, gradePoint: 9, description: 'Excellent' },
  { grade: 'A', minPercentage: 70, gradePoint: 8, description: 'Very Good' },
  { grade: 'B+', minPercentage: 60, gradePoint: 7, description: 'Good' },
  { grade: 'B', minPercentage: 55, gradePoint: 6, description: 'Above Average' },
  { grade: 'C', minPercentage: 50, gradePoint: 5, description: 'Average' },
  { grade: 'P', minPercentage: 40, gradePoint: 4, description: 'Pass' },
  { grade: 'F', minPercentage: 0, gradePoint: 0, description: 'Fail' }
];

const gradeScaleSchema = new mongoose.Schema(
  {
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null
    },
    name: {
      type: String,
      default: 'Standard 10-Point CBCS Grade Scale',
      trim: true
    },
    maxGradePoint: {
      type: Number,
      default: 10,
      min: 4,
      max: 10
    },
    passPercentage: {
      type: Number,
      default: 40,
      min: 0,
      max: 100
    },
    bands: {
      type: [
        {
          grade: { type: String, required: true, trim: true },
          minPercentage: { type: Number, required: true, min: 0, max: 100 },
          gradePoint: { type: Number, required: true, min: 0, max: 10 },
          description: { type: String, default: '' }
        }
      ],
      default: () => DEFAULT_GRADE_BANDS.map((b) => ({ ...b }))
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  { timestamps: true }
);

gradeScaleSchema.index({ campusId: 1 }, { unique: true });

const GradeScale = mongoose.model('GradeScale', gradeScaleSchema);
GradeScale.DEFAULT_GRADE_BANDS = DEFAULT_GRADE_BANDS;

module.exports = GradeScale;
