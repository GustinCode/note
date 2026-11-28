import { COLLECTIONS, LIST_KIND } from '../models/constants.js';

export function createListRepository(db) {
  const getCollection = (kind) =>
    db.collection(kind === LIST_KIND.TASK ? COLLECTIONS.TASK_LISTS : COLLECTIONS.NOTE_LISTS);

  return {
    async findById(kind, id) {
      return getCollection(kind).findOne({ _id: id });
    },

    async findAll(kind) {
      return getCollection(kind).find({}).toArray();
    },

    async findByWorkspace(kind, workspaceId, { status } = {}) {
      const query = { workspace_id: workspaceId };
      if (status) query.status = status;
      return getCollection(kind).find(query).sort({ position: 1, created_at: 1 }).toArray();
    },

    async countByWorkspace(kind, workspaceId) {
      return getCollection(kind).countDocuments({ workspace_id: workspaceId });
    },

    async getNextPosition(kind, workspaceId) {
      const last = await getCollection(kind)
        .find({ workspace_id: workspaceId })
        .sort({ position: -1 })
        .limit(1)
        .toArray();
      return last.length > 0 ? (last[0].position ?? 0) + 1 : 0;
    },

    async insert(kind, doc) {
      await getCollection(kind).insertOne(doc);
      return doc;
    },

    async updateById(kind, id, update) {
      return getCollection(kind).findOneAndUpdate(
        { _id: id },
        { $set: update },
        { returnDocument: 'after' }
      );
    },

    async bulkUpdatePositions(kind, workspaceId, orderedIds, now = new Date()) {
      const ops = orderedIds.map((id, index) => ({
        updateOne: {
          filter: { _id: id, workspace_id: workspaceId },
          update: { $set: { position: index, updated_at: now } }
        }
      }));
      if (ops.length > 0) {
        await getCollection(kind).bulkWrite(ops);
      }
      return this.findByWorkspace(kind, workspaceId);
    },

    async deleteById(kind, id) {
      return getCollection(kind).deleteOne({ _id: id });
    },

    async deleteByWorkspace(kind, workspaceId) {
      return getCollection(kind).deleteMany({ workspace_id: workspaceId });
    }
  };
}
