const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters long'],
      maxlength: [100, 'Name cannot exceed 100 characters']
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      trim: true,
      lowercase: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address']
    },
    passwordHash: {
      type: String,
      required: [true, 'Password is required']
    },
    role: {
      type: String,
      enum: {
        values: ['admin', 'hod', 'coordinator', 'teacher', 'staff', 'parent'],
        message: '{VALUE} is not a valid role'
      },
      default: 'teacher'
    },
    department: {
      type: String,
      trim: true,
      default: 'Computer Science & Engineering'
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null
    },
    phone: {
      type: String,
      trim: true,
      default: ''
    },
    linkedStudents: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Student'
      }
    ],
    // Security: Account Lockout, 2FA / OTP & Password Reset
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, default: '' },
    emailOtpHash: { type: String, default: '' },
    emailOtpExpires: { type: Date, default: null },
    resetTokenHash: { type: String, default: '' },
    resetTokenExpires: { type: Date, default: null },
    lastLoginIp: { type: String, default: '' },
    lastLoginAt: { type: Date, default: null },
    notificationPrefs: {
      email: { type: Boolean, default: true },
      sms: { type: Boolean, default: false },
      whatsapp: { type: Boolean, default: false },
      inApp: { type: Boolean, default: true }
    }
  },
  {
    timestamps: true
  }
);

userSchema.methods.comparePassword = async function (enteredPassword) {
  return bcrypt.compare(enteredPassword, this.passwordHash);
};

userSchema.statics.hashPassword = async function (plainPassword) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(plainPassword, salt);
};

userSchema.methods.toJSON = function () {
  const user = this.toObject();
  delete user.passwordHash;
  delete user.twoFactorSecret;
  delete user.emailOtpHash;
  delete user.resetTokenHash;
  return user;
};

module.exports = mongoose.model('User', userSchema);
