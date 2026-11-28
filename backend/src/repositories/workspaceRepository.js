import { COLLECTIONS, WORKSPACE_STATUS } from '../models/constants.js';

export function createWorkspaceRepository(db) {
  const collection = () => db.collection(COLLECTIONS.WORKSPACES);

  return {
    async findById(id) {
      return collection().findOne({ _id: id });
    },

    async findAll({ status, ownerUserId } = {}) {
      const query = {};
      if (status) query.status = status;
      if (ownerUserId) query.owner_user_id = ownerUserId;
      return collection().find(query).sort({ created_at: 1 }).toArray();
    },

    async countActive(ownerUserId) {
      const query = { status: WORKSPACE_STATUS.ACTIVE };
      if (ownerUserId) query.owner_user_id = ownerUserId;
      return collection().countDocuments(query);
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

    async deleteById(id) {
      return collection().deleteOne({ _id: id });
    }
  };
}
