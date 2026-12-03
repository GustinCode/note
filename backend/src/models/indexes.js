import { COLLECTIONS } from './constants.js';

export async function ensureIndexes(db) {
  await Promise.all([
    // workspaces
    db.collection(COLLECTIONS.WORKSPACES).createIndexes([
      { key: { owner_user_id: 1, status: 1 }, name: 'idx_workspaces_owner_status' },
      { key: { status: 1, created_at: 1 }, name: 'idx_workspaces_status_created' }
    ]),

    // note_lists
    db.collection(COLLECTIONS.NOTE_LISTS).createIndexes([
      { key: { workspace_id: 1, status: 1, position: 1 }, name: 'idx_note_lists_ws_status_pos' }
    ]),

    // task_lists
    db.collection(COLLECTIONS.TASK_LISTS).createIndexes([
      { key: { workspace_id: 1, status: 1, position: 1 }, name: 'idx_task_lists_ws_status_pos' }
    ]),

    // notes (unified notes + tasks)
    db.collection(COLLECTIONS.NOTES).createIndexes([
      { key: { workspace_id: 1, list_id: 1, status: 1 }, name: 'idx_notes_ws_list_status' },
      { key: { workspace_id: 1, type: 1, status: 1 }, name: 'idx_notes_ws_type_status' },
      { key: { list_id: 1, status: 1 }, name: 'idx_notes_list_status' },
      { key: { 'content_file.storage_key': 1 }, unique: true, name: 'uniq_notes_storage_key' },
      {
        key: { idempotency_key: 1 },
        unique: true,
        sparse: true,
        name: 'uniq_notes_idempotency_key'
      }
    ]),

    // file_operations (durable recovery queue/log)
    db.collection(COLLECTIONS.FILE_OPERATIONS).createIndexes([
      { key: { operation_key: 1 }, unique: true, name: 'uniq_file_ops_operation_key' },
      { key: { status: 1, next_retry_at: 1 }, name: 'idx_file_ops_status_next_retry' },
      { key: { record_id: 1, status: 1 }, name: 'idx_file_ops_record_status' },
      { key: { workspace_id: 1, status: 1 }, name: 'idx_file_ops_workspace_status' }
    ]),

    // modules (add-ons & integrations registry)
    db.collection(COLLECTIONS.MODULES).createIndexes([
      { key: { slug: 1 }, unique: true, name: 'uniq_modules_slug' }
    ])
  ]);
}
