const mongoose = require('mongoose');

const badgeSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    description: {
      type: String,
      required: true,
      trim: true
    },
    icon: {
      type: String,
      default: 'fa-award'
    },
    color: {
      type: String,
      default: '#6366f1'
    },
    category: {
      type: String,
      enum: ['consistency', 'recovery', 'excellence', 'punctuality', 'integrity'],
      default: 'consistency'
    },
    points: {
      type: Number,
      default: 50,
      min: 0
    },
    active: {
      type: Boolean,
      default: true
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Badge', badgeSchema);
