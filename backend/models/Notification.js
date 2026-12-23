const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  recipient: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true,
  },
  recipientRole: {
    type: String,
    enum: ['student', 'alumni', 'employer', 'admin'],
  },
  category: {
    type: String,
    enum: ['connection', 'job', 'message', 'event', 'campaign', 'admin', 'post'],
    default: 'admin',
    index: true,
  },
  type: { type: String, required: true },
  title: { type: String, default: '' },
  message: { type: String, required: true },
  universityName: { type: String },
  eventKey: { type: String, index: true },
  payload: { type: Object },
  read: { type: Boolean, default: false, index: true },
  createdAt: { type: Date, default: Date.now },
});

// Prevent duplicate notification creation for the same recipient + eventKey
notificationSchema.index(
  { recipient: 1, eventKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      recipient: { $exists: true },
      eventKey: { $exists: true },
    },
  }
);

notificationSchema.index({ recipient: 1, read: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
