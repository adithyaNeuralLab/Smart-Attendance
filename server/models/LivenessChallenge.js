const mongoose = require('mongoose');

const livenessChallengeSchema = new mongoose.Schema(
  {
    token: {
      type: String,
      required: true,
      unique: true
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      default: null
    },
    issuedBy: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null
    },
    challengeType: {
      type: String,
      enum: ['blink', 'turn_left', 'turn_right', 'smile'],
      required: true
    },
    mode: {
      type: String,
      enum: ['student', 'kiosk'],
      default: 'student'
    },
    used: {
      type: Boolean,
      default: false,
      index: true
    },
    usedAt: {
      type: Date,
      default: null
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 }
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('LivenessChallenge', livenessChallengeSchema);
