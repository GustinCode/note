import { ObjectId } from 'mongodb';
import { AppError, ERROR_CODES } from '../errors/AppError.js';
import {
  DEFAULT_USER_ID,
  FILE_OP_STATUS,
  FILE_OP_TYPE,
  LIST_KIND,
  NOTE_LIST_STATUS,
  RECORD_STATUS,
  RECORD_TYPE,
  TASK_LIST_STATUS,
  WORKSPACE_STATUS
} from '../models/constants.js';
import {
  assertNoForbiddenStorageFields,
  convertRecordSchema,
  createRecordSchema,
  deleteRecordSchema,
  moveRecordSchema,
  parseObjectId,
  updateRecordSchema,
  validateAllowedStringParam,
  validateWithSchema
} from '../models/schemas.js';
import { buildStorageKeyForId } from './storageService.js';

function isLockActiveForOther(record, sessionId, now = new Date()) {
  const lock = record?.editing_lock;
  if (!lock || !lock.expires_at) return false;
  const expiresAt = lock.expires_at instanceof Date ? lock.expires_at : new Date(lock.expires_at);
  if (expiresAt.getTime() <= now.getTime()) return false;
  return lock.session_id !== sessionId;
}

function parseOptionalObjectId(raw, fieldName) {
  if (raw === null || raw === undefined || raw === '') return null;
  return parseObjectId(raw, fieldName);
}

function serializeRecord(doc, content = undefined) {
  if (!doc) return null;
  const base = {
    _id: doc._id.toHexString(),
    workspace_id: doc.workspace_id.toHexString(),
    list_id: doc.list_id ? doc.list_id.toHexString() : null,
    type: doc.type,
    title: doc.title,
    content_file: doc.content_file,
    status: doc.status,
    created_by: doc.created_by,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
    completed_at: doc.completed_at ?? null,
    archived_at: doc.archived_at ?? null,
    editing_lock: doc.editing_lock ?? null
  };
  if (content !== undefined) {
    base.content = content;
  }
  return base;
}

export function createNoteService({
  userRepository,
  workspaceRepository,
  listRepository,
  noteRepository,
  fileOperationRepository,
  storageService,
  config,
  logger
}) {
  function assertEditingLock(record, sessionId, now = new Date()) {
    if (isLockActiveForOther(record, sessionId, now)) {
      throw new AppError({
        code: ERROR_CODES.EDITING_LOCK_CONFLICT,
        statusCode: 409,
        message: 'This item is currently being edited in another session',
        details: {
          locked_by_session: record.editing_lock.session_id,
          locked_at: record.editing_lock.locked_at,
          expires_at: record.editing_lock.expires_at
        }
      });
    }
  }

  function assertNotPendingDeletion(record) {
    if (record.status === RECORD_STATUS.PENDING_DELETION) {
      throw new AppError({
        code: ERROR_CODES.RECORD_PENDING_DELETION,
        statusCode: 409,
        message: 'Record is in pending deletion state and cannot be modified'
      });
    }
  }

  async function assertActiveParentContext(record, { checkListArchived = true } = {}) {
    const workspace = await workspaceRepository.findById(record.workspace_id);
    if (!workspace) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_NOT_FOUND,
        statusCode: 404,
        message: 'Workspace not found'
      });
    }
    if (workspace.status === WORKSPACE_STATUS.ARCHIVED) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_ARCHIVED,
        statusCode: 409,
        message: 'Workspace is archived (read-only); restore the workspace first'
      });
    }

    if (checkListArchived && record.list_id) {
      const expectedKind = record.type === RECORD_TYPE.TASK ? LIST_KIND.TASK : LIST_KIND.NOTE;
      const list = await listRepository.findById(expectedKind, record.list_id);
      if (!list) {
        throw new AppError({
          code: ERROR_CODES.LIST_NOT_FOUND,
          statusCode: 404,
          message: 'Parent list not found'
        });
      }
      if (list.status === NOTE_LIST_STATUS.ARCHIVED || list.status === TASK_LIST_STATUS.ARCHIVED) {
        throw new AppError({
          code: ERROR_CODES.LIST_ARCHIVED,
          statusCode: 409,
          message:
            'Parent list is archived; restore the list or move the record to an active list first'
        });
      }
    }
  }

  async function validateTargetWorkspaceAndList({ workspaceId, listId, recordType }) {
    const workspace = await workspaceRepository.findById(workspaceId);
    if (!workspace) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_NOT_FOUND,
        statusCode: 404,
        message: 'Workspace not found'
      });
    }
    if (workspace.status === WORKSPACE_STATUS.ARCHIVED) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_ARCHIVED,
        statusCode: 409,
        message: 'Cannot add or move records into an archived workspace'
      });
    }

    if (listId === null || listId === undefined) {
      if (recordType === RECORD_TYPE.TASK) {
        throw new AppError({
          code: ERROR_CODES.VALIDATION_ERROR,
          statusCode: 400,
          message: 'Tasks must belong to a task list'
        });
      }
      return { workspace, list: null };
    }

    const expectedKind = recordType === RECORD_TYPE.TASK ? LIST_KIND.TASK : LIST_KIND.NOTE;
    const oppositeKind = expectedKind === LIST_KIND.TASK ? LIST_KIND.NOTE : LIST_KIND.TASK;

    const list = await listRepository.findById(expectedKind, listId);
    if (!list) {
      const wrongKindList = await listRepository.findById(oppositeKind, listId);
      if (wrongKindList) {
        throw new AppError({
          code: ERROR_CODES.LIST_TYPE_MISMATCH,
          statusCode: 400,
          message: `A record of type '${recordType}' cannot be placed in a '${oppositeKind}' list`
        });
      }
      throw new AppError({
        code: ERROR_CODES.LIST_NOT_FOUND,
        statusCode: 404,
        message: 'Target list not found'
      });
    }

    if (!list.workspace_id.equals(workspaceId)) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_MISMATCH,
        statusCode: 400,
        message: 'Target list does not belong to the specified workspace'
      });
    }

    if (list.status === NOTE_LIST_STATUS.ARCHIVED || list.status === TASK_LIST_STATUS.ARCHIVED) {
      throw new AppError({
        code: ERROR_CODES.LIST_ARCHIVED,
        statusCode: 409,
        message: 'Archived lists cannot receive new or moved records'
      });
    }

    if (expectedKind === LIST_KIND.TASK && list.status === TASK_LIST_STATUS.COMPLETED) {
      throw new AppError({
        code: ERROR_CODES.LIST_COMPLETED,
        statusCode: 409,
        message: 'Completed task lists cannot receive new tasks until reopened'
      });
    }

    return { workspace, list };
  }

  async function syncTaskListCompletion(listId) {
    if (!listId) return null;
    const taskList = await listRepository.findById(LIST_KIND.TASK, listId);
    if (!taskList || taskList.status === TASK_LIST_STATUS.ARCHIVED) {
      return null;
    }

    const tasks = await noteRepository.findMetadataByQuery({
      listId,
      type: RECORD_TYPE.TASK
    });
    const relevantTasks = tasks.filter(
      (t) => t.status === RECORD_STATUS.ACTIVE || t.status === RECORD_STATUS.COMPLETED
    );

    const now = new Date();
    if (
      relevantTasks.length > 0 &&
      relevantTasks.every((t) => t.status === RECORD_STATUS.COMPLETED)
    ) {
      if (taskList.status !== TASK_LIST_STATUS.COMPLETED) {
        return listRepository.updateById(LIST_KIND.TASK, listId, {
          status: TASK_LIST_STATUS.COMPLETED,
          completed_at: now,
          updated_at: now
        });
      }
      return taskList;
    }

    if (
      taskList.status === TASK_LIST_STATUS.COMPLETED &&
      (relevantTasks.length === 0 || relevantTasks.some((t) => t.status === RECORD_STATUS.ACTIVE))
    ) {
      return listRepository.updateById(LIST_KIND.TASK, listId, {
        status: TASK_LIST_STATUS.ACTIVE,
        completed_at: null,
        updated_at: now
      });
    }

    return taskList;
  }

  async function createRecord(rawInput, { userId = DEFAULT_USER_ID, idempotencyKey } = {}) {
    assertNoForbiddenStorageFields(rawInput);
    const input = validateWithSchema(createRecordSchema, rawInput);

    const workspaceId = parseObjectId(input.workspace_id, 'workspace_id');
    const listId = parseOptionalObjectId(input.list_id, 'list_id');
    const desiredStatus = input.status ?? RECORD_STATUS.ACTIVE;

    if (input.type === RECORD_TYPE.NOTE && desiredStatus === RECORD_STATUS.COMPLETED) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STATE_FOR_TYPE,
        statusCode: 400,
        message: 'Notes cannot have status completed'
      });
    }

    if (userRepository) {
      const creator = await userRepository.findById(userId);
      if (!creator) {
        throw new AppError({
          code: ERROR_CODES.USER_NOT_FOUND,
          statusCode: 400,
          message: 'Creator user does not exist'
        });
      }
    }

    // Idempotency check BEFORE creating any file or record
    const normalizedIdemKey =
      typeof idempotencyKey === 'string' && idempotencyKey.trim().length > 0
        ? idempotencyKey.trim()
        : null;

    let existingReclaimableOp = null;
    if (normalizedIdemKey) {
      const existingByKey = await noteRepository.findByIdempotencyKey(normalizedIdemKey);
      if (existingByKey) {
        if (existingByKey.status === RECORD_STATUS.PENDING_DELETION) {
          throw new AppError({
            code: ERROR_CODES.RECORD_PENDING_DELETION,
            statusCode: 409,
            message: 'Record associated with this Idempotency-Key is pending deletion',
            pending: true
          });
        }
        const content = await storageService.readMarkdown(existingByKey.content_file?.storage_key);
        return { record: serializeRecord(existingByKey, content), replayed: true };
      }

      const existingOp = await fileOperationRepository.findByOperationKey(
        `create:${normalizedIdemKey}`
      );
      if (existingOp) {
        if (existingOp.status === FILE_OP_STATUS.COMPLETED) {
          const rec = await noteRepository.findById(existingOp.record_id);
          if (rec) {
            if (rec.status === RECORD_STATUS.PENDING_DELETION) {
              throw new AppError({
                code: ERROR_CODES.RECORD_PENDING_DELETION,
                statusCode: 409,
                message: 'Record associated with this Idempotency-Key is pending deletion',
                pending: true
              });
            }
            const content = await storageService.readMarkdown(rec.content_file?.storage_key);
            return { record: serializeRecord(rec, content), replayed: true };
          }
          if (existingOp.payload?.record_created === true) {
            throw new AppError({
              code: ERROR_CODES.INVALID_STATE_TRANSITION,
              statusCode: 409,
              message: 'Record previously created with this Idempotency-Key was permanently deleted'
            });
          }
          // Previous attempt never persisted a record (e.g. cleanup completed by recovery): reclaimable!
          existingReclaimableOp = existingOp;
        } else if (existingOp.status === FILE_OP_STATUS.PROCESSING) {
          const lockActive =
            existingOp.locked_until && new Date(existingOp.locked_until).getTime() > Date.now();
          if (lockActive) {
            throw new AppError({
              code: ERROR_CODES.IDEMPOTENCY_IN_PROGRESS,
              statusCode: 409,
              message: 'An operation with this Idempotency-Key is already in progress',
              pending: true,
              operationId: existingOp._id.toHexString()
            });
          }
          throw new AppError({
            code: ERROR_CODES.OPERATION_PENDING_RECOVERY,
            statusCode: 503,
            message: 'Previous creation attempt is pending recovery',
            pending: true,
            operationId: existingOp._id.toHexString()
          });
        } else if (existingOp.status === FILE_OP_STATUS.PENDING) {
          throw new AppError({
            code: ERROR_CODES.OPERATION_PENDING_RECOVERY,
            statusCode: 503,
            message: 'Previous creation attempt is pending recovery',
            pending: true,
            operationId: existingOp._id.toHexString()
          });
        } else if (existingOp.status === FILE_OP_STATUS.FAILED) {
          existingReclaimableOp = existingOp;
        }
      }
    }

    await validateTargetWorkspaceAndList({
      workspaceId,
      listId,
      recordType: input.type
    });

    let recordId = new ObjectId();
    if (existingReclaimableOp?.record_id) {
      const existingByRecordId = await noteRepository.findById(existingReclaimableOp.record_id);
      if (!existingByRecordId) {
        recordId = existingReclaimableOp.record_id;
      }
    }
    const contentRefBase = buildStorageKeyForId(recordId.toHexString());
    const now = new Date();
    const operationKey = normalizedIdemKey
      ? `create:${normalizedIdemKey}`
      : `create:${recordId.toHexString()}`;
    const hadPendingCleanupFile = Boolean(existingReclaimableOp?.payload?.compensation_delete_file);

    const opPayload = {
      storage_key: contentRefBase.storage_key,
      workspace_id: workspaceId.toHexString(),
      list_id: listId ? listId.toHexString() : null,
      type: input.type,
      title: input.title,
      status: desiredStatus,
      created_by: userId,
      idempotency_key: normalizedIdemKey,
      compensation_delete_file: false,
      record_created: false
    };

    let opId;
    if (existingReclaimableOp) {
      const reclaimed = await fileOperationRepository.reclaimFailedOperation(
        existingReclaimableOp._id,
        {
          record_id: recordId,
          workspace_id: workspaceId,
          status: FILE_OP_STATUS.PROCESSING,
          max_attempts: config.recoveryMaxAttempts,
          last_error: null,
          payload: opPayload,
          lock_owner: 'inline',
          locked_until: new Date(now.getTime() + 30000),
          next_retry_at: now,
          updated_at: now,
          completed_at: null
        },
        [FILE_OP_STATUS.FAILED, FILE_OP_STATUS.COMPLETED]
      );
      if (!reclaimed) {
        throw new AppError({
          code: ERROR_CODES.IDEMPOTENCY_IN_PROGRESS,
          statusCode: 409,
          message: 'Duplicate concurrent request for this Idempotency-Key',
          pending: true
        });
      }
      opId = reclaimed._id;
    } else {
      opId = new ObjectId();
      const opDoc = {
        _id: opId,
        operation_key: operationKey,
        type: FILE_OP_TYPE.CREATE,
        record_id: recordId,
        workspace_id: workspaceId,
        status: FILE_OP_STATUS.PROCESSING,
        attempts: 1,
        max_attempts: config.recoveryMaxAttempts,
        last_error: null,
        payload: opPayload,
        lock_owner: 'inline',
        locked_until: new Date(now.getTime() + 30000),
        next_retry_at: now,
        created_at: now,
        updated_at: now,
        completed_at: null
      };

      try {
        await fileOperationRepository.insert(opDoc);
      } catch (err) {
        if (err && err.code === 11000 && normalizedIdemKey) {
          throw new AppError({
            code: ERROR_CODES.IDEMPOTENCY_IN_PROGRESS,
            statusCode: 409,
            message: 'Duplicate concurrent request for this Idempotency-Key',
            pending: true
          });
        }
        throw new AppError({
          code: ERROR_CODES.DB_OPERATION_FAILED,
          statusCode: 503,
          message: 'Failed to register durable operation before file creation'
        });
      }
    }

    // Step 2 & 3: Write Markdown file atomically and verify (with short bounded retry for recoverable failures)
    let contentFile;
    let lastWriteError = null;
    const inlineAttempts = 2;
    for (let attempt = 1; attempt <= inlineAttempts; attempt += 1) {
      try {
        contentFile = await storageService.writeMarkdownAtomic(
          contentRefBase.storage_key,
          input.content
        );
        lastWriteError = null;
        break;
      } catch (fileErr) {
        lastWriteError = fileErr;
        if (fileErr instanceof AppError && fileErr.code === ERROR_CODES.INVALID_STORAGE_PATH) {
          break;
        }
      }
    }

    if (lastWriteError) {
      const retryAt = new Date(Date.now() + config.recoveryBaseDelayMs);
      const failUpdate = {
        status: FILE_OP_STATUS.FAILED,
        attempts: inlineAttempts,
        last_error: lastWriteError?.message || 'File write failed',
        lock_owner: null,
        locked_until: null,
        next_retry_at: retryAt,
        updated_at: new Date()
      };
      if (hadPendingCleanupFile) {
        failUpdate['payload.compensation_delete_file'] = true;
      }
      await fileOperationRepository.updateById(opId, failUpdate);
      throw new AppError({
        code: ERROR_CODES.FILE_WRITE_FAILED,
        statusCode: 503,
        message: 'Could not create Markdown file; record was not created',
        details: { operation_id: opId.toHexString() },
        operationId: opId.toHexString()
      });
    }

    // Step 4: Persist metadata in MongoDB
    const noteDoc = {
      _id: recordId,
      workspace_id: workspaceId,
      list_id: listId,
      type: input.type,
      title: input.title,
      content_file: contentFile,
      status: desiredStatus,
      created_by: userId,
      created_at: now,
      updated_at: now,
      completed_at: desiredStatus === RECORD_STATUS.COMPLETED ? now : null,
      archived_at: null,
      editing_lock: null
    };
    if (normalizedIdemKey) {
      noteDoc.idempotency_key = normalizedIdemKey;
    }

    try {
      await noteRepository.insert(noteDoc);
    } catch (dbErr) {
      logger?.error('MongoDB insert failed after file creation; attempting compensation', {
        record_id: recordId.toHexString(),
        storage_key: contentFile.storage_key,
        error: dbErr?.message
      });

      // Compensate by removing the just-created file so no orphan remains
      try {
        await storageService.deleteFileAndVerify(contentFile.storage_key);
        await fileOperationRepository.updateById(opId, {
          status: FILE_OP_STATUS.FAILED,
          last_error: `DB insert failed (${dbErr?.message}); file compensated/removed`,
          lock_owner: null,
          locked_until: null,
          updated_at: new Date()
        });
        throw new AppError({
          code: ERROR_CODES.DB_OPERATION_FAILED,
          statusCode: 503,
          message: 'Database write failed after file creation; file was rolled back',
          details: { operation_id: opId.toHexString() },
          operationId: opId.toHexString()
        });
      } catch (compErr) {
        if (compErr instanceof AppError && compErr.code === ERROR_CODES.DB_OPERATION_FAILED) {
          throw compErr;
        }
        // Compensation failed: leave durable pending op so recovery removes the orphan file
        await fileOperationRepository.updateById(opId, {
          status: FILE_OP_STATUS.PENDING,
          'payload.compensation_delete_file': true,
          last_error: `DB insert failed (${dbErr?.message}) and compensation delete failed (${compErr?.message})`,
          lock_owner: null,
          locked_until: null,
          next_retry_at: new Date(Date.now() + config.recoveryBaseDelayMs),
          updated_at: new Date()
        });
        throw new AppError({
          code: ERROR_CODES.OPERATION_PENDING_RECOVERY,
          statusCode: 503,
          message: 'Creation failed and cleanup is pending automated recovery',
          pending: true,
          operationId: opId.toHexString()
        });
      }
    }

    await fileOperationRepository.updateById(opId, {
      status: FILE_OP_STATUS.COMPLETED,
      'payload.record_created': true,
      lock_owner: null,
      locked_until: null,
      completed_at: new Date(),
      updated_at: new Date()
    });

    if (input.type === RECORD_TYPE.TASK && listId) {
      await syncTaskListCompletion(listId);
    }

    return { record: serializeRecord(noteDoc, input.content), replayed: false };
  }

  async function listRecords({ workspaceId, listId, type, status } = {}) {
    const query = {};
    if (workspaceId) query.workspaceId = parseObjectId(workspaceId, 'workspace_id');
    if (listId === null || listId === 'none' || listId === 'null') {
      query.listId = null;
    } else if (listId) {
      query.listId = parseObjectId(listId, 'list_id');
    }
    const validatedType = validateAllowedStringParam(
      type,
      [RECORD_TYPE.NOTE, RECORD_TYPE.TASK],
      'type'
    );
    if (validatedType) query.type = validatedType;
    const validatedStatus = validateAllowedStringParam(
      status,
      [RECORD_STATUS.ACTIVE, RECORD_STATUS.COMPLETED, RECORD_STATUS.ARCHIVED],
      'status'
    );
    if (validatedStatus) query.status = validatedStatus;

    // Metadata only — never reads Markdown files from disk (Section 14.3)
    const docs = await noteRepository.findMetadataByQuery(query);
    return docs.map((doc) => serializeRecord(doc));
  }

  async function getRecordById(rawId) {
    const id = parseObjectId(rawId, 'id');
    const doc = await noteRepository.findById(id);
    if (!doc) {
      throw new AppError({
        code: ERROR_CODES.RECORD_NOT_FOUND,
        statusCode: 404,
        message: 'Record not found'
      });
    }
    if (doc.status === RECORD_STATUS.PENDING_DELETION) {
      throw new AppError({
        code: ERROR_CODES.RECORD_PENDING_DELETION,
        statusCode: 409,
        message: 'Record deletion is pending recovery',
        pending: true
      });
    }
    const content = await storageService.readMarkdown(doc.content_file?.storage_key);
    return serializeRecord(doc, content);
  }

  async function updateRecord(rawId, rawInput, { sessionId } = {}) {
    assertNoForbiddenStorageFields(rawInput);
    const id = parseObjectId(rawId, 'id');
    const input = validateWithSchema(updateRecordSchema, rawInput);

    const existing = await noteRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.RECORD_NOT_FOUND,
        statusCode: 404,
        message: 'Record not found'
      });
    }
    assertNotPendingDeletion(existing);
    const now = new Date();
    assertEditingLock(existing, sessionId, now);

    if (existing.status === RECORD_STATUS.ARCHIVED) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STATE_TRANSITION,
        statusCode: 409,
        message: 'Archived records must be restored before editing'
      });
    }

    await assertActiveParentContext(existing, { checkListArchived: true });

    if (existing.type === RECORD_TYPE.NOTE && input.status === RECORD_STATUS.COMPLETED) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STATE_FOR_TYPE,
        statusCode: 400,
        message: 'Notes cannot have status completed'
      });
    }

    const metadataUpdate = { updated_at: now };
    if (existing.editing_lock?.expires_at) {
      const lockExpires =
        existing.editing_lock.expires_at instanceof Date
          ? existing.editing_lock.expires_at
          : new Date(existing.editing_lock.expires_at);
      if (lockExpires.getTime() <= now.getTime()) {
        metadataUpdate.editing_lock = null;
      } else if (sessionId && existing.editing_lock.session_id === sessionId) {
        metadataUpdate.editing_lock = {
          ...existing.editing_lock,
          expires_at: new Date(now.getTime() + config.editingLockTtlMs)
        };
      }
    }

    if (input.title !== undefined) {
      metadataUpdate.title = input.title;
    }
    if (input.status !== undefined) {
      metadataUpdate.status = input.status;
      if (existing.type === RECORD_TYPE.TASK) {
        metadataUpdate.completed_at = input.status === RECORD_STATUS.COMPLETED ? now : null;
      }
    }

    let finalContent;
    if (input.content !== undefined) {
      let previousContent = null;
      try {
        previousContent = await storageService.readMarkdown(existing.content_file?.storage_key);
      } catch {
        previousContent = null;
      }

      const opId = new ObjectId();
      await fileOperationRepository.insert({
        _id: opId,
        operation_key: `update:${id.toHexString()}:${opId.toHexString()}`,
        type: FILE_OP_TYPE.UPDATE,
        record_id: id,
        workspace_id: existing.workspace_id,
        status: FILE_OP_STATUS.PROCESSING,
        attempts: 1,
        max_attempts: config.recoveryMaxAttempts,
        last_error: null,
        payload: {
          storage_key: existing.content_file?.storage_key,
          metadata_update: null
        },
        lock_owner: 'inline',
        locked_until: new Date(now.getTime() + 30000),
        next_retry_at: now,
        created_at: now,
        updated_at: now,
        completed_at: null
      });

      let newContentFile;
      try {
        newContentFile = await storageService.writeMarkdownAtomic(
          existing.content_file?.storage_key,
          input.content
        );
      } catch (fileErr) {
        await fileOperationRepository.updateById(opId, {
          status: FILE_OP_STATUS.FAILED,
          last_error: fileErr?.message || 'File update failed',
          lock_owner: null,
          locked_until: null,
          updated_at: new Date()
        });
        throw new AppError({
          code: ERROR_CODES.FILE_WRITE_FAILED,
          statusCode: 503,
          message: 'Failed to update Markdown file; metadata was not modified',
          operationId: opId.toHexString()
        });
      }

      metadataUpdate.content_file = newContentFile;

      try {
        const updated = await noteRepository.updateById(id, metadataUpdate);
        await fileOperationRepository.updateById(opId, {
          status: FILE_OP_STATUS.COMPLETED,
          lock_owner: null,
          locked_until: null,
          completed_at: new Date(),
          updated_at: new Date()
        });
        if (existing.type === RECORD_TYPE.TASK && input.status !== undefined) {
          await syncTaskListCompletion(existing.list_id);
        }
        return serializeRecord(updated, input.content);
      } catch (dbErr) {
        logger?.error('DB metadata update failed after file write; attempting rollback', {
          record_id: id.toHexString(),
          error: dbErr?.message
        });

        let rolledBack = false;
        if (previousContent !== null) {
          try {
            await storageService.writeMarkdownAtomic(
              existing.content_file?.storage_key,
              previousContent
            );
            rolledBack = true;
          } catch {
            rolledBack = false;
          }
        }

        if (rolledBack) {
          await fileOperationRepository.updateById(opId, {
            status: FILE_OP_STATUS.FAILED,
            last_error: `DB update failed (${dbErr?.message}); previous file content restored`,
            lock_owner: null,
            locked_until: null,
            updated_at: new Date()
          });
          throw new AppError({
            code: ERROR_CODES.DB_OPERATION_FAILED,
            statusCode: 503,
            message: 'Metadata update failed; content file was rolled back to prevent divergence',
            operationId: opId.toHexString()
          });
        }

        await fileOperationRepository.updateById(opId, {
          status: FILE_OP_STATUS.PENDING,
          'payload.metadata_update': metadataUpdate,
          last_error: `DB update failed (${dbErr?.message}) and rollback failed; pending recovery`,
          lock_owner: null,
          locked_until: null,
          next_retry_at: new Date(Date.now() + config.recoveryBaseDelayMs),
          updated_at: new Date()
        });
        throw new AppError({
          code: ERROR_CODES.OPERATION_PENDING_RECOVERY,
          statusCode: 503,
          message: 'Content written but metadata synchronization is pending recovery',
          pending: true,
          operationId: opId.toHexString()
        });
      }
    }

    const updated = await noteRepository.updateById(id, metadataUpdate);
    if (existing.type === RECORD_TYPE.TASK && input.status !== undefined) {
      await syncTaskListCompletion(existing.list_id);
    }
    finalContent = await storageService.readMarkdown(updated.content_file?.storage_key);
    return serializeRecord(updated, finalContent);
  }

  async function archiveRecord(rawId, { sessionId } = {}) {
    const id = parseObjectId(rawId, 'id');
    const existing = await noteRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.RECORD_NOT_FOUND,
        statusCode: 404,
        message: 'Record not found'
      });
    }
    assertNotPendingDeletion(existing);
    const now = new Date();
    assertEditingLock(existing, sessionId, now);
    await assertActiveParentContext(existing, { checkListArchived: false });

    if (existing.status === RECORD_STATUS.ARCHIVED) {
      return serializeRecord(existing);
    }

    const updated = await noteRepository.updateById(id, {
      status: RECORD_STATUS.ARCHIVED,
      archived_at: now,
      editing_lock: null,
      updated_at: now
    });

    if (existing.type === RECORD_TYPE.TASK && existing.list_id) {
      await syncTaskListCompletion(existing.list_id);
    }

    return serializeRecord(updated);
  }

  async function restoreRecord(rawId, { sessionId } = {}) {
    const id = parseObjectId(rawId, 'id');
    const existing = await noteRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.RECORD_NOT_FOUND,
        statusCode: 404,
        message: 'Record not found'
      });
    }
    assertNotPendingDeletion(existing);
    const now = new Date();
    assertEditingLock(existing, sessionId, now);
    await assertActiveParentContext(existing, { checkListArchived: true });

    if (existing.status !== RECORD_STATUS.ARCHIVED) {
      return serializeRecord(existing);
    }

    const restoredStatus =
      existing.type === RECORD_TYPE.TASK && existing.completed_at
        ? RECORD_STATUS.COMPLETED
        : RECORD_STATUS.ACTIVE;

    const updated = await noteRepository.updateById(id, {
      status: restoredStatus,
      archived_at: null,
      editing_lock: null,
      updated_at: now
    });

    if (existing.type === RECORD_TYPE.TASK && existing.list_id) {
      await syncTaskListCompletion(existing.list_id);
    }

    return serializeRecord(updated);
  }

  async function convertRecord(rawId, rawInput, { sessionId } = {}) {
    assertNoForbiddenStorageFields(rawInput);
    const id = parseObjectId(rawId, 'id');
    const input = validateWithSchema(convertRecordSchema, rawInput);
    const targetListId = parseOptionalObjectId(input.target_list_id, 'target_list_id');

    const existing = await noteRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.RECORD_NOT_FOUND,
        statusCode: 404,
        message: 'Record not found'
      });
    }
    assertNotPendingDeletion(existing);
    assertEditingLock(existing, sessionId);

    if (existing.status === RECORD_STATUS.ARCHIVED) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STATE_TRANSITION,
        statusCode: 409,
        message: 'Archived records must be restored before conversion'
      });
    }

    if (existing.type === input.target_type) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STATE_TRANSITION,
        statusCode: 400,
        message: `Record is already of type '${input.target_type}'`
      });
    }

    await validateTargetWorkspaceAndList({
      workspaceId: existing.workspace_id,
      listId: targetListId,
      recordType: input.target_type
    });

    // Verify existing Markdown file is accessible before committing conversion
    const verification = await storageService.verifyFileExists(existing.content_file?.storage_key);
    if (!verification.exists || !verification.valid) {
      throw new AppError({
        code: ERROR_CODES.FILE_READ_FAILED,
        statusCode: 409,
        message: 'Cannot convert record because its Markdown file is missing or inaccessible'
      });
    }

    const oldListId = existing.list_id;
    const oldType = existing.type;
    const now = new Date();

    const update = {
      type: input.target_type,
      list_id: targetListId,
      updated_at: now
    };
    if (input.target_type === RECORD_TYPE.NOTE) {
      update.completed_at = null;
      if (existing.status === RECORD_STATUS.COMPLETED) {
        update.status = RECORD_STATUS.ACTIVE;
      }
    }

    const updated = await noteRepository.updateById(id, update);

    if (oldType === RECORD_TYPE.TASK && oldListId) {
      await syncTaskListCompletion(oldListId);
    }
    if (input.target_type === RECORD_TYPE.TASK && targetListId) {
      await syncTaskListCompletion(targetListId);
    }

    const content = await storageService.readMarkdown(updated.content_file?.storage_key);
    return serializeRecord(updated, content);
  }

  async function moveRecord(rawId, rawInput, { sessionId, deferTaskListSync = false } = {}) {
    assertNoForbiddenStorageFields(rawInput);
    const id = parseObjectId(rawId, 'id');
    const input = validateWithSchema(moveRecordSchema, rawInput);
    const targetWorkspaceId = parseObjectId(input.target_workspace_id, 'target_workspace_id');
    const targetListId = parseOptionalObjectId(input.target_list_id, 'target_list_id');

    const existing = await noteRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.RECORD_NOT_FOUND,
        statusCode: 404,
        message: 'Record not found'
      });
    }
    assertNotPendingDeletion(existing);
    assertEditingLock(existing, sessionId);

    await validateTargetWorkspaceAndList({
      workspaceId: targetWorkspaceId,
      listId: targetListId,
      recordType: existing.type
    });

    // Verify Markdown file integrity before moving references
    const verification = await storageService.verifyFileExists(existing.content_file?.storage_key);
    if (!verification.exists || !verification.valid) {
      throw new AppError({
        code: ERROR_CODES.FILE_READ_FAILED,
        statusCode: 409,
        message: 'Cannot move record because its Markdown file is missing or inaccessible'
      });
    }

    const now = new Date();
    const opId = new ObjectId();
    await fileOperationRepository.insert({
      _id: opId,
      operation_key: `move:${id.toHexString()}:${opId.toHexString()}`,
      type: FILE_OP_TYPE.MOVE,
      record_id: id,
      workspace_id: targetWorkspaceId,
      status: FILE_OP_STATUS.PROCESSING,
      attempts: 1,
      max_attempts: config.recoveryMaxAttempts,
      last_error: null,
      payload: {
        source_workspace_id: existing.workspace_id.toHexString(),
        source_list_id: existing.list_id ? existing.list_id.toHexString() : null,
        target_workspace_id: targetWorkspaceId.toHexString(),
        target_list_id: targetListId ? targetListId.toHexString() : null
      },
      lock_owner: 'inline',
      locked_until: new Date(now.getTime() + 30000),
      next_retry_at: now,
      created_at: now,
      updated_at: now,
      completed_at: null
    });

    const oldListId = existing.list_id;

    let updated;
    try {
      // Preserves _id, created_at, created_by, and content_file unchanged!
      updated = await noteRepository.updateById(id, {
        workspace_id: targetWorkspaceId,
        list_id: targetListId,
        updated_at: now
      });
    } catch (dbErr) {
      await fileOperationRepository.updateById(opId, {
        status: FILE_OP_STATUS.PENDING,
        last_error: dbErr?.message || 'DB move update failed',
        lock_owner: null,
        locked_until: null,
        next_retry_at: new Date(Date.now() + config.recoveryBaseDelayMs),
        updated_at: new Date()
      });
      throw new AppError({
        code: ERROR_CODES.OPERATION_PENDING_RECOVERY,
        statusCode: 503,
        message: 'Move operation failed and was registered for recovery',
        pending: true,
        operationId: opId.toHexString()
      });
    }

    await fileOperationRepository.updateById(opId, {
      status: FILE_OP_STATUS.COMPLETED,
      lock_owner: null,
      locked_until: null,
      completed_at: new Date(),
      updated_at: new Date()
    });

    if (existing.type === RECORD_TYPE.TASK && !deferTaskListSync) {
      if (oldListId) await syncTaskListCompletion(oldListId);
      if (targetListId) await syncTaskListCompletion(targetListId);
    }

    const content = await storageService.readMarkdown(updated.content_file?.storage_key);
    return serializeRecord(updated, content);
  }

  async function deleteRecord(rawId, rawInput = {}, { sessionId, skipConfirm = false } = {}) {
    const id = parseObjectId(rawId, 'id');
    if (!skipConfirm) {
      const parsed = validateWithSchema(deleteRecordSchema, rawInput || {});
      if (parsed.confirm !== true) {
        throw new AppError({
          code: ERROR_CODES.CONFIRMATION_REQUIRED,
          statusCode: 400,
          message: 'Permanent deletion requires explicit confirmation (confirm: true)'
        });
      }
    }

    const existing = await noteRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.RECORD_NOT_FOUND,
        statusCode: 404,
        message: 'Record not found'
      });
    }

    if (existing.status !== RECORD_STATUS.PENDING_DELETION) {
      assertEditingLock(existing, sessionId);
    }

    const now = new Date();
    const operationKey = `delete:${id.toHexString()}`;
    let op = await fileOperationRepository.findByOperationKey(operationKey);

    if (!op) {
      op = {
        _id: new ObjectId(),
        operation_key: operationKey,
        type: FILE_OP_TYPE.DELETE,
        record_id: id,
        workspace_id: existing.workspace_id,
        status: FILE_OP_STATUS.PROCESSING,
        attempts: 1,
        max_attempts: config.recoveryMaxAttempts,
        last_error: null,
        payload: {
          storage_key: existing.content_file?.storage_key,
          file_deleted: false,
          list_id: existing.list_id ? existing.list_id.toHexString() : null,
          type: existing.type
        },
        lock_owner: 'inline',
        locked_until: new Date(now.getTime() + 30000),
        next_retry_at: now,
        created_at: now,
        updated_at: now,
        completed_at: null
      };
      try {
        await fileOperationRepository.insert(op);
      } catch (err) {
        if (err && err.code === 11000) {
          throw new AppError({
            code: ERROR_CODES.PENDING_OPERATION_CONFLICT,
            statusCode: 409,
            message: 'A delete operation for this record is already in progress',
            pending: true
          });
        }
        throw err;
      }
    } else {
      const claimed = await fileOperationRepository.claimOperationInline(op._id, { now });
      if (!claimed) {
        throw new AppError({
          code: ERROR_CODES.PENDING_OPERATION_CONFLICT,
          statusCode: 409,
          message: 'A delete operation for this record is already in progress',
          pending: true,
          operationId: op._id.toHexString()
        });
      }
      op = claimed;
    }

    // Strict Order Step 1-3: Validate, delete file, and VERIFY file no longer exists
    try {
      await storageService.deleteFileAndVerify(existing.content_file?.storage_key);
    } catch (fileErr) {
      // NEVER delete MongoDB document if file deletion failed!
      await fileOperationRepository.updateById(op._id, {
        status: FILE_OP_STATUS.PENDING,
        'payload.file_deleted': false,
        last_error: fileErr?.message || 'File deletion failed',
        lock_owner: null,
        locked_until: null,
        next_retry_at: new Date(Date.now() + config.recoveryBaseDelayMs),
        updated_at: new Date()
      });
      throw new AppError({
        code: ERROR_CODES.FILE_DELETE_FAILED,
        statusCode: 503,
        message: 'Could not delete Markdown file; database record was preserved and recovery was scheduled',
        pending: true,
        operationId: op._id.toHexString()
      });
    }

    // Strict Order Step 4: Only NOW delete the MongoDB document
    try {
      await noteRepository.deleteById(id);
    } catch (dbErr) {
      logger?.error('MongoDB delete failed after Markdown file was already deleted', {
        record_id: id.toHexString(),
        storage_key: existing.content_file?.storage_key,
        error: dbErr?.message
      });

      // Mark document pending_deletion so normal editing is prevented
      try {
        await noteRepository.updateById(id, {
          status: RECORD_STATUS.PENDING_DELETION,
          editing_lock: null,
          updated_at: new Date()
        });
      } catch (markErr) {
        logger?.error('Could not mark record pending_deletion after DB delete error', {
          record_id: id.toHexString(),
          error: markErr?.message
        });
      }

      await fileOperationRepository.updateById(op._id, {
        status: FILE_OP_STATUS.PENDING,
        'payload.file_deleted': true,
        last_error: dbErr?.message || 'MongoDB deletion failed after file removal',
        lock_owner: null,
        locked_until: null,
        next_retry_at: new Date(Date.now() + config.recoveryBaseDelayMs),
        updated_at: new Date()
      });

      throw new AppError({
        code: ERROR_CODES.DELETE_PENDING_RECOVERY,
        statusCode: 503,
        message: 'File was deleted, but database deletion failed and is pending automated recovery',
        pending: true,
        operationId: op._id.toHexString()
      });
    }

    // Step 5: Confirm completion
    await fileOperationRepository.updateById(op._id, {
      status: FILE_OP_STATUS.COMPLETED,
      'payload.file_deleted': true,
      lock_owner: null,
      locked_until: null,
      completed_at: new Date(),
      updated_at: new Date()
    });

    if (existing.type === RECORD_TYPE.TASK && existing.list_id) {
      await syncTaskListCompletion(existing.list_id);
    }

    return { deleted: true, id: id.toHexString() };
  }

  async function acquireLock(rawId, { sessionId } = {}) {
    if (!sessionId) {
      throw new AppError({
        code: ERROR_CODES.SESSION_ID_REQUIRED,
        statusCode: 400,
        message: 'X-Session-Id header is required to acquire an editing lock'
      });
    }
    const id = parseObjectId(rawId, 'id');
    const existing = await noteRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.RECORD_NOT_FOUND,
        statusCode: 404,
        message: 'Record not found'
      });
    }
    assertNotPendingDeletion(existing);
    if (existing.status === RECORD_STATUS.ARCHIVED) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STATE_TRANSITION,
        statusCode: 409,
        message: 'Archived records cannot acquire an editing lock until restored'
      });
    }
    await assertActiveParentContext(existing, { checkListArchived: true });

    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.editingLockTtlMs);
    const updated = await noteRepository.acquireOrRenewLock(id, {
      sessionId,
      now,
      expiresAt
    });

    if (!updated) {
      const current = await noteRepository.findById(id);
      throw new AppError({
        code: ERROR_CODES.EDITING_LOCK_CONFLICT,
        statusCode: 409,
        message: 'This item is currently being edited in another session',
        details: {
          locked_by_session: current?.editing_lock?.session_id,
          locked_at: current?.editing_lock?.locked_at,
          expires_at: current?.editing_lock?.expires_at
        }
      });
    }

    return {
      record_id: id.toHexString(),
      editing_lock: updated.editing_lock
    };
  }

  async function releaseLock(rawId, { sessionId } = {}) {
    if (!sessionId) {
      throw new AppError({
        code: ERROR_CODES.SESSION_ID_REQUIRED,
        statusCode: 400,
        message: 'X-Session-Id header is required to release an editing lock'
      });
    }
    const id = parseObjectId(rawId, 'id');
    const existing = await noteRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.RECORD_NOT_FOUND,
        statusCode: 404,
        message: 'Record not found'
      });
    }

    const now = new Date();
    const updated = await noteRepository.releaseLock(id, { sessionId, now });
    if (!updated && isLockActiveForOther(existing, sessionId, now)) {
      throw new AppError({
        code: ERROR_CODES.EDITING_LOCK_CONFLICT,
        statusCode: 409,
        message: 'Cannot release an active lock owned by another session'
      });
    }

    return { record_id: id.toHexString(), editing_lock: null };
  }

  return {
    createRecord,
    listRecords,
    getRecordById,
    updateRecord,
    archiveRecord,
    restoreRecord,
    convertRecord,
    moveRecord,
    deleteRecord,
    acquireLock,
    releaseLock,
    syncTaskListCompletion,
    validateTargetWorkspaceAndList,
    assertEditingLock
  };
}
