import { COLLECTIONS } from '../models/constants.js';

export function createUserRepository(db) {
  const collection = () => db.collection(COLLECTIONS.USERS);

  return {
    async findById(id) {
      return collection().findOne({ _id: id });
    },

    async upsertDefaultUser({ id, name, now = new Date() }) {
      await collection().updateOne(
        { _id: id },
        {
          $setOnInsert: {
            _id: id,
            name,
            created_at: now,
            updated_at: now
          }
        },
        { upsert: true }
      );
      return collection().findOne({ _id: id });
    }
  };
}
