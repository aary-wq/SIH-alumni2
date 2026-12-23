const mongoose = require('mongoose');
const Notification = require('../models/Notification');

function normalizeUniversity(name) {
  return String(name || '').trim().toLowerCase();
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Case-insensitive regex filter for matching an institution name accurately.
 */
function buildUniversityMatchRegex(universityName) {
  const clean = String(universityName || '').trim();
  if (!clean) return null;
  return new RegExp(`^${escapeRegExp(clean)}$`, 'i');
}

/**
 * Creates recipient-scoped, deduplicated notifications safely without failing
 * the caller transaction if one notification hits a duplicate key or error.
 */
async function createNotificationsForRecipients({
  recipients = [],
  type,
  category,
  title,
  message,
  payload = {},
  eventKeyPrefix = '',
  universityName = '',
  io = null,
}) {
  if (!Array.isArray(recipients) || recipients.length === 0) return [];

  const uniqueById = new Map();
  for (const r of recipients) {
    if (!r) continue;
    const idStr = typeof r === 'object' && r._id ? String(r._id) : String(r);
    if (!mongoose.Types.ObjectId.isValid(idStr)) continue;
    if (!uniqueById.has(idStr)) {
      uniqueById.set(idStr, {
        _id: new mongoose.Types.ObjectId(idStr),
        role: typeof r === 'object' && r.role ? r.role : undefined,
        universityName: typeof r === 'object' && r.universityName ? r.universityName : universityName,
      });
    }
  }

  const created = [];
  for (const [recipientId, meta] of uniqueById.entries()) {
    const eventKey = eventKeyPrefix ? `${eventKeyPrefix}:${recipientId}` : undefined;

    try {
      let doc;
      if (eventKey) {
        const res = await Notification.updateOne(
          { recipient: meta._id, eventKey },
          {
            $setOnInsert: {
              recipient: meta._id,
              ...(meta.role && { recipientRole: meta.role }),
              category,
              type,
              title: title || '',
              message,
              ...(meta.universityName && { universityName: meta.universityName }),
              eventKey,
              payload,
              read: false,
              createdAt: new Date(),
            },
          },
          { upsert: true }
        );
        if (res.upsertedId) {
          doc = await Notification.findById(res.upsertedId).lean();
        }
      } else {
        doc = await Notification.create({
          recipient: meta._id,
          ...(meta.role && { recipientRole: meta.role }),
          category,
          type,
          title: title || '',
          message,
          ...(meta.universityName && { universityName: meta.universityName }),
          payload,
          read: false,
        });
      }

      if (doc) {
        created.push(doc);
        if (io) {
          io.to(recipientId).emit('newNotification', {
            id: String(doc._id),
            category: doc.category,
            type: doc.type,
            title: doc.title,
            message: doc.message,
          });
        }
      }
    } catch (err) {
      // Ignore duplicate key races cleanly so parallel triggers never duplicate or crash
      if (err && err.code !== 11000) {
        console.warn('[Notifications] Failed creating notification:', err.message);
      }
    }
  }

  return created;
}

/**
 * Resolves relevant notification category icons & default titles cleanly for API serialization.
 */
function formatNotificationForClient(n) {
  const payload = n.payload || {};
  const createdAt = n.createdAt ? new Date(n.createdAt) : new Date();
  const category =
    n.category ||
    (n.type === 'connection' || n.type === 'connection_accepted'
      ? 'connection'
      : String(n.type || '').startsWith('job')
      ? 'job'
      : n.type === 'message'
      ? 'message'
      : String(n.type || '').startsWith('event')
      ? 'event'
      : String(n.type || '').includes('campaign') || String(n.type || '').includes('donation')
      ? 'campaign'
      : 'admin');

  let defaultTitle = 'Platform Notification';
  if (category === 'connection') defaultTitle = n.type === 'connection_accepted' ? 'Connection Accepted' : 'New Connection Request';
  else if (category === 'job') defaultTitle = 'Job Update';
  else if (category === 'message') defaultTitle = 'New Message';
  else if (category === 'event') defaultTitle = 'Event Update';
  else if (category === 'campaign') defaultTitle = 'Campaign Update';
  else if (category === 'admin') defaultTitle = 'Administrative Activity';

  return {
    id: String(n._id),
    _id: String(n._id),
    type: category,
    rawType: n.type,
    category,
    title: n.title || defaultTitle,
    message: n.message,
    details: payload.details || null,
    avatar: payload.avatar || null,
    requestId: payload.requestId ? String(payload.requestId) : null,
    jobId: payload.jobId ? String(payload.jobId) : null,
    campaignId: payload.campaignId ? String(payload.campaignId) : null,
    eventId: payload.eventId ? String(payload.eventId) : null,
    conversationId: payload.conversationId || null,
    senderId: payload.senderId ? String(payload.senderId) : null,
    fromUserId: payload.fromUserId ? String(payload.fromUserId) : null,
    isRead: Boolean(n.read),
    read: Boolean(n.read),
    createdAt: createdAt.toISOString(),
    time: createdAt.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
    payload,
  };
}

module.exports = {
  normalizeUniversity,
  buildUniversityMatchRegex,
  createNotificationsForRecipients,
  formatNotificationForClient,
};
