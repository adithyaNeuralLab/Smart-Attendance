const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const studentSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Student name is required'],
      trim: true,
      maxlength: [100, 'Student name cannot exceed 100 characters']
    },
    usn: {
      type: String,
      required: [true, 'USN is required'],
      unique: true,
      trim: true,
      uppercase: true,
      index: true
    },
    passwordHash: {
      type: String,
      required: [true, 'Password is required']
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      trim: true,
      lowercase: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address']
    },
    department: {
      type: String,
      required: [true, 'Department is required'],
      trim: true
    },
    semester: {
      type: Number,
      required: [true, 'Semester is required'],
      min: [1, 'Semester must be between 1 and 8'],
      max: [8, 'Semester must be between 1 and 8']
    },
    section: {
      type: String,
      required: [true, 'Section is required'],
      trim: true,
      uppercase: true,
      maxlength: [5, 'Section should be short (e.g., A, B, C)']
    },
    phone: {
      type: String,
      trim: true,
      default: ''
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null
    },
    rfidUid: {
      type: String,
      trim: true,
      uppercase: true,
      sparse: true,
      unique: true
    },
    parentEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: ''
    },
    parentPhone: {
      type: String,
      trim: true,
      default: ''
    },
    internalScore: {
      type: Number,
      default: 78,
      min: 0,
      max: 100
    },
    leaveBalances: {
      medical: { type: Number, default: 10 },
      academic: { type: Number, default: 8 },
      duty: { type: Number, default: 10 },
      personal: { type: Number, default: 5 }
    },
    biometricConsent: {
      consented: { type: Boolean, default: false },
      consentedAt: { type: Date, default: null },
      revokedAt: { type: Date, default: null },
      method: { type: String, enum: ['None', 'Face', 'WebAuthn'], default: 'None' },
      enrolled: { type: Boolean, default: false },
      enrolledAt: { type: Date, default: null },
      frameCount: { type: Number, default: 0 },
      accessibilityExempt: { type: Boolean, default: false },
      accessibilityReason: { type: String, default: '' },
      faceDescriptorHash: { type: String, default: '' }
    },
    // Security: Account Lockout, 2FA / OTP & Password Reset
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    twoFactorEnabled: { type: Boolean, default: false },
    emailOtpHash: { type: String, default: '' },
    emailOtpExpires: { type: Date, default: null },
    resetTokenHash: { type: String, default: '' },
    resetTokenExpires: { type: Date, default: null },
    lastLoginIp: { type: String, default: '' },
    lastLoginAt: { type: Date, default: null },
    // Anti-Proxy Device Binding & Last Scan Telemetry
    boundDevice: {
      fingerprintHash: { type: String, default: '' },
      platform: { type: String, default: '' },
      userAgentSummary: { type: String, default: '' },
      boundAt: { type: Date, default: null },
      approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
    },
    pendingDeviceApproval: {
      fingerprintHash: { type: String, default: '' },
      platform: { type: String, default: '' },
      userAgentSummary: { type: String, default: '' },
      requestedAt: { type: Date, default: null },
      status: { type: String, enum: ['none', 'pending', 'approved', 'rejected'], default: 'none' }
    },
    lastScanTelemetry: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      scannedAt: { type: Date, default: null },
      sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'AttendanceSession', default: null }
    },
    // Student Engagement, Opt-In Leaderboard & Weekly Recap Preferences
    engagementPrefs: {
      leaderboardOptIn: { type: Boolean, default: false },
      anonymizedAlias: { type: Boolean, default: true },
      displayAlias: { type: String, trim: true, maxlength: 40, default: '' },
      weeklyRecapNotifications: { type: Boolean, default: true }
    }
  },
  {
    timestamps: true
  }
);

studentSchema.index({ department: 1, semester: 1, section: 1 });
studentSchema.index({ campusId: 1, department: 1 });

studentSchema.methods.comparePassword = async function (enteredPassword) {
  if (!this.passwordHash) return false;
  return bcrypt.compare(enteredPassword, this.passwordHash);
};

studentSchema.statics.hashPassword = async function (plainPassword) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(plainPassword, salt);
};

studentSchema.methods.toJSON = function () {
  const student = this.toObject();
  delete student.passwordHash;
  delete student.emailOtpHash;
  delete student.resetTokenHash;
  if (student.biometricConsent) {
    delete student.biometricConsent.faceDescriptorHash;
  }
  return student;
};

module.exports = mongoose.model('Student', studentSchema);
