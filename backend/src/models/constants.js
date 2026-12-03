export const DEFAULT_USER_ID = 'user_1';
export const DEFAULT_USER_NAME = 'Default User';
export const DEFAULT_WORKSPACE_NAME = 'Workspace Inicial';

export const COLLECTIONS = Object.freeze({
  USERS: 'users',
  WORKSPACES: 'workspaces',
  NOTE_LISTS: 'note_lists',
  TASK_LISTS: 'task_lists',
  NOTES: 'notes',
  FILE_OPERATIONS: 'file_operations',
  MODULES: 'modules'
});

export const MODULE_STATUS = Object.freeze({
  ENABLED: 'enabled',
  DISABLED: 'disabled'
});

export const BUILT_IN_MODULES = Object.freeze({
  MARKDOWN_TRANSCRIBER: 'markdown-transcriber'
});

export const WORKSPACE_STATUS = Object.freeze({
  ACTIVE: 'active',
  ARCHIVED: 'archived'
});

export const NOTE_LIST_STATUS = Object.freeze({
  ACTIVE: 'active',
  ARCHIVED: 'archived'
});

export const TASK_LIST_STATUS = Object.freeze({
  ACTIVE: 'active',
  COMPLETED: 'completed',
  ARCHIVED: 'archived'
});

export const RECORD_TYPE = Object.freeze({
  NOTE: 'note',
  TASK: 'task'
});

export const LIST_KIND = Object.freeze({
  NOTE: 'note',
  TASK: 'task'
});

export const RECORD_STATUS = Object.freeze({
  ACTIVE: 'active',
  COMPLETED: 'completed',
  ARCHIVED: 'archived',
  PENDING_DELETION: 'pending_deletion'
});

export const FILE_OP_TYPE = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  MOVE: 'move'
});

export const FILE_OP_STATUS = Object.freeze({
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed'
});

export const FORBIDDEN_CLIENT_STORAGE_FIELDS = Object.freeze([
  'content_file',
  'storage_key',
  'filename',
  'file_path',
  'filePath',
  'path'
]);
