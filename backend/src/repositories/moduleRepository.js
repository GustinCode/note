import { ObjectId } from 'mongodb';
import { COLLECTIONS, MODULE_STATUS } from '../models/constants.js';

export function createModuleRepository(db) {
  const collection = db.collection(COLLECTIONS.MODULES);

  return {
    async findAll() {
      return collection.find({}).sort({ created_at: 1, slug: 1 }).toArray();
    },

    async findBySlug(slug) {
      return collection.findOne({ slug });
    },

    async upsertBuiltInModule({
      slug,
      name,
      description,
      version,
      capabilities = [],
      now = new Date()
    }) {
      return collection.findOneAndUpdate(
        { slug },
        {
          $set: {
            name,
            description,
            version,
            capabilities
          },
          $setOnInsert: {
            _id: new ObjectId(),
            slug,
            status: MODULE_STATUS.ENABLED,
            stats: {
              imports_count: 0,
              notes_created: 0,
              tasks_created: 0,
              task_lists_created: 0
            },
            recent_imports: [],
            last_run_at: null,
            created_at: now,
            updated_at: now
          }
        },
        { upsert: true, returnDocument: 'after' }
      );
    },

    async updateStatus(slug, { status, now = new Date() }) {
      return collection.findOneAndUpdate(
        { slug },
        {
          $set: {
            status,
            updated_at: now
          }
        },
        { returnDocument: 'after' }
      );
    },

    async findCachedImport(slug, idempotencyKey) {
      if (!idempotencyKey) return null;
      const doc = await collection.findOne(
        { slug, 'recent_imports.key': idempotencyKey },
        { projection: { recent_imports: 1 } }
      );
      if (!doc || !Array.isArray(doc.recent_imports)) return null;
      const found = doc.recent_imports.find((item) => item.key === idempotencyKey);
      return found?.result ?? null;
    },

    async recordImportSuccess(
      slug,
      {
        notesCreated = 0,
        tasksCreated = 0,
        taskListsCreated = 0,
        idempotencyEntry = null,
        now = new Date()
      } = {}
    ) {
      const update = {
        $inc: {
          'stats.imports_count': 1,
          'stats.notes_created': notesCreated,
          'stats.tasks_created': tasksCreated,
          'stats.task_lists_created': taskListsCreated
        },
        $set: {
          last_run_at: now,
          updated_at: now
        }
      };

      if (idempotencyEntry && idempotencyEntry.key) {
        update.$push = {
          recent_imports: {
            $each: [idempotencyEntry],
            $slice: -100
          }
        };
      }

      return collection.findOneAndUpdate({ slug }, update, { returnDocument: 'after' });
    }
  };
}
