import { COLLECTIONS, FILE_OP_STATUS } from '../models/constants.js';

export function createFileOperationRepository(db) {
  const collection = () => db.collection(COLLECTIONS.FILE_OPERATIONS);

  return {
    async findById(id) {
      return collection().findOne({ _id: id });
    },

    async findByOperationKey(operationKey) {
      return collection().findOne({ operation_key: operationKey });
    },

    async findAll({ status, limit = 100 } = {}) {
      const query = {};
      if (status) query.status = status;
      return collection().find(query).sort({ updated_at: -1 }).limit(limit).toArray();
    },

    async hasActiveOperationsForWorkspace(workspaceId) {
      const wsHex = workspaceId.toHexString();
      const count = await collection().countDocuments({
        status: { $in: [FILE_OP_STATUS.PENDING, FILE_OP_STATUS.PROCESSING] },
        $or: [{ workspace_id: workspaceId }, { 'payload.source_workspace_id': wsHex }]
      });
      return count > 0;
    },

    async hasActiveOperationsForRecords(recordIds) {
      if (!recordIds || recordIds.length === 0) return false;
      const count = await collection().countDocuments({
        record_id: { $in: recordIds },
        status: { $in: [FILE_OP_STATUS.PENDING, FILE_OP_STATUS.PROCESSING] }
      });
      return count > 0;
    },

    async findStaleOrFailed(staleBeforeDate) {
      return collection()
        .find({
          $or: [
            { status: FILE_OP_STATUS.FAILED },
            {
              status: { $in: [FILE_OP_STATUS.PENDING, FILE_OP_STATUS.PROCESSING] },
              created_at: { $lte: staleBeforeDate }
            }
          ]
        })
        .sort({ created_at: 1 })
        .toArray();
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

    async claimNextPending({ workerId, now, lockDurationMs = 30000 }) {
      const lockedUntil = new Date(now.getTime() + lockDurationMs);
      return collection().findOneAndUpdate(
        {
          $or: [
            {
              status: FILE_OP_STATUS.PENDING,
              next_retry_at: { $lte: now }
            },
            {
              status: FILE_OP_STATUS.PROCESSING,
              locked_until: { $lte: now }
            }
          ]
        },
        {
          $set: {
            status: FILE_OP_STATUS.PROCESSING,
            lock_owner: workerId,
            locked_until: lockedUntil,
            updated_at: now
          },
          $inc: { attempts: 1 }
        },
        {
          sort: { next_retry_at: 1, created_at: 1 },
          returnDocument: 'after'
        }
      );
    },

    async reclaimFailedOperation(id, update, allowedStatuses = [FILE_OP_STATUS.FAILED]) {
      return collection().findOneAndUpdate(
        { _id: id, status: { $in: allowedStatuses } },
        {
          $set: {
            attempts: 1,
            ...update
          }
        },
        { returnDocument: 'after' }
      );
    },

    async claimOperationInline(id, { now, lockDurationMs = 30000 }) {
      const lockedUntil = new Date(now.getTime() + lockDurationMs);
      const reclaimedFailed = await collection().findOneAndUpdate(
        { _id: id, status: FILE_OP_STATUS.FAILED },
        {
          $set: {
            status: FILE_OP_STATUS.PROCESSING,
            attempts: 1,
            lock_owner: 'inline',
            locked_until: lockedUntil,
            updated_at: now
          }
        },
        { returnDocument: 'after' }
      );
      if (reclaimedFailed) return reclaimedFailed;

      return collection().findOneAndUpdate(
        {
          _id: id,
          $or: [
            { status: FILE_OP_STATUS.PENDING },
            { status: FILE_OP_STATUS.PROCESSING, locked_until: { $lte: now } }
          ]
        },
        {
          $set: {
            status: FILE_OP_STATUS.PROCESSING,
            lock_owner: 'inline',
            locked_until: lockedUntil,
            updated_at: now
          },
          $inc: { attempts: 1 }
        },
        { returnDocument: 'after' }
      );
    },

    async resetFailedToPending(id, now = new Date()) {
      const resetFromFailed = await collection().findOneAndUpdate(
        { _id: id, status: FILE_OP_STATUS.FAILED },
        {
          $set: {
            status: FILE_OP_STATUS.PENDING,
            attempts: 0,
            next_retry_at: now,
            lock_owner: null,
            locked_until: null,
            updated_at: now
          }
        },
        { returnDocument: 'after' }
      );
      if (resetFromFailed) return resetFromFailed;

      return collection().findOneAndUpdate(
        { _id: id, status: FILE_OP_STATUS.PENDING },
        {
          $set: {
            status: FILE_OP_STATUS.PENDING,
            next_retry_at: now,
            lock_owner: null,
            locked_until: null,
            updated_at: now
          }
        },
        { returnDocument: 'after' }
      );
    }
  };
}
