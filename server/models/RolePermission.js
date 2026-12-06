const mongoose = require('mongoose');

const rolePermissionSchema = new mongoose.Schema(
  {
    roleName: {
      type: String,
      required: true,
      enum: ['admin', 'hod', 'coordinator', 'teacher', 'staff', 'student', 'parent'],
      unique: true
    },
    displayName: { type: String, required: true, trim: true },
    permissions: { type: [String], default: [] },
    description: { type: String, trim: true, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('RolePermission', rolePermissionSchema);
