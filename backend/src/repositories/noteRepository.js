import { COLLECTIONS, RECORD_STATUS } from '../models/constants.js';

export function createNoteRepository(db) {
  const collection = () => db.collection(COLLECTIONS.NOTES);

  return {
    async findById(id) {
      return collection().findOne({ _id: id });
    },

    async findByIdempotencyKey(idempotencyKey) {
      return collection().findOne({ idempotency_key: idempotencyKey });
    },

    async findAll(filter = {}) {
      return collection().find(filter).sort({ updated_at: -1, created_at: -1 }).toArray();
    },

    async findMetadataByQuery({ workspaceId, listId, type, status, includePendingDeletion = false } = {}) {
      const query = {};
      if (workspaceId) query.workspace_id = workspaceId;
      if (listId !== undefined) query.list_id = listId;
      if (type) query.type = type;
      if (status) {
        query.status = status;
      } else if (!includePendingDeletion) {
        query.status = { $ne: RECORD_STATUS.PENDING_DELETION };
      }
      return collection().find(query).sort({ updated_at: -1, created_at: -1 }).toArray();
    },

    async findByWorkspace(workspaceId) {
      return collection().find({ workspace_id: workspaceId }).toArray();
    },

    async findByList(listId) {
      return collection().find({ list_id: listId }).toArray();
    },

    async countByWorkspaceGrouped(workspaceId) {
      const docs = await collection()
        .find({ workspace_id: workspaceId, status: { $ne: RECORD_STATUS.PENDING_DELETION } })
        .project({ type: 1, status: 1 })
        .toArray();
      let notes = 0;
      let tasks = 0;
      let archived = 0;
      for (const d of docs) {
        if (d.type === 'note') notes += 1;
        if (d.type === 'task') tasks += 1;
        if (d.status === RECORD_STATUS.ARCHIVED) archived += 1;
      }
      return { total: docs.length, notes, tasks, archived };
    },

    async countByList(listId) {
      return collection().countDocuments({
        list_id: listId,
        status: { $ne: RECORD_STATUS.PENDING_DELETION }
      });
    },

    async insert(doc) {
      await collection().insertOne(doc);
      return doc;
    },

    async updateById(id, update) {
      return collection().findOneAndUpdate(
        { _id: id },
        { $set: update },
        { returnDocument: 'after' }
      );
    },

    async updateManyByList(listId, filterExtra, update) {
      return collection().updateMany({ list_id: listId, ...filterExtra }, { $set: update });
    },

    async updateWorkspaceForRecords(recordIds, targetWorkspaceId, now = new Date()) {
      if (!recordIds || recordIds.length === 0) return { modifiedCount: 0 };
      return collection().updateMany(
        { _id: { $in: recordIds } },
        { $set: { workspace_id: targetWorkspaceId, updated_at: now } }
      );
    },

    async hasPendingDeletionInWorkspace(workspaceId) {
      const count = await collection().countDocuments({
        workspace_id: workspaceId,
        status: RECORD_STATUS.PENDING_DELETION
      });
      return count > 0;
    },

    async hasPendingDeletionInList(listId) {
      const count = await collection().countDocuments({
        list_id: listId,
        status: RECORD_STATUS.PENDING_DELETION
      });
      return count > 0;
    },

    async acquireOrRenewLock(id, { sessionId, now, expiresAt }) {
      return collection().findOneAndUpdate(
        {
          _id: id,
          status: { $ne: RECORD_STATUS.PENDING_DELETION },
          $or: [
            { editing_lock: null },
            { editing_lock: { $exists: false } },
            { 'editing_lock.session_id': sessionId },
            { 'editing_lock.expires_at': { $lte: now } }
          ]
        },
        {
          $set: {
            editing_lock: {
              session_id: sessionId,
              locked_at: now,
              expires_at: expiresAt
            }
          }
        },
        { returnDocument: 'after' }
      );
    },

    async releaseLock(id, { sessionId, now }) {
      return collection().findOneAndUpdate(
        {
          _id: id,
          $or: [
            { 'editing_lock.session_id': sessionId },
            { 'editing_lock.expires_at': { $lte: now } }
          ]
        },
        { $set: { editing_lock: null } },
        { returnDocument: 'after' }
      );
    },

    async clearLocksByWorkspace(workspaceId) {
      return collection().updateMany(
        { workspace_id: workspaceId, editing_lock: { $ne: null } },
        { $set: { editing_lock: null } }
      );
    },

    async clearLocksByList(listId) {
      return collection().updateMany(
        { list_id: listId, editing_lock: { $ne: null } },
        { $set: { editing_lock: null } }
      );
    },

    async deleteById(id) {
      return collection().deleteOne({ _id: id });
    }
  };
}
