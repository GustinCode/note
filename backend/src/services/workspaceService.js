import { ObjectId } from 'mongodb';
import { AppError, ERROR_CODES } from '../errors/AppError.js';
import {
  DEFAULT_USER_ID,
  LIST_KIND,
  RECORD_STATUS,
  RECORD_TYPE,
  WORKSPACE_STATUS
} from '../models/constants.js';
import {
  createWorkspaceSchema,
  deleteWorkspaceSchema,
  parseObjectId,
  updateWorkspaceSchema,
  validateAllowedStringParam,
  validateWithSchema
} from '../models/schemas.js';

function serializeWorkspace(doc) {
  if (!doc) return null;
  return {
    _id: doc._id.toHexString(),
    owner_user_id: doc.owner_user_id,
    name: doc.name,
    status: doc.status,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
    archived_at: doc.archived_at ?? null
  };
}

export function createWorkspaceService({
  userRepository,
  workspaceRepository,
  listRepository,
  noteRepository,
  fileOperationRepository,
  noteService
}) {
  const ownerLifecycleLocks = new Map();

  async function withOwnerLifecycleLock(ownerKey, fn) {
    const key = String(ownerKey || DEFAULT_USER_ID);
    const prev = ownerLifecycleLocks.get(key) || Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const current = prev.then(() => gate);
    ownerLifecycleLocks.set(key, current);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (ownerLifecycleLocks.get(key) === current) {
        ownerLifecycleLocks.delete(key);
      }
    }
  }
  async function listWorkspaces({ status } = {}) {
    const validatedStatus = validateAllowedStringParam(
      status,
      Object.values(WORKSPACE_STATUS),
      'status'
    );
    const docs = await workspaceRepository.findAll({ status: validatedStatus });
    return docs.map(serializeWorkspace);
  }

  async function getWorkspaceById(rawId) {
    const id = parseObjectId(rawId, 'id');
    const doc = await workspaceRepository.findById(id);
    if (!doc) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_NOT_FOUND,
        statusCode: 404,
        message: 'Workspace not found'
      });
    }
    return serializeWorkspace(doc);
  }

  async function createWorkspace(rawInput, { userId = DEFAULT_USER_ID } = {}) {
    const input = validateWithSchema(createWorkspaceSchema, rawInput);
    const owner = await userRepository.findById(userId);
    if (!owner) {
      throw new AppError({
        code: ERROR_CODES.USER_NOT_FOUND,
        statusCode: 400,
        message: 'Owner user does not exist'
      });
    }

    const now = new Date();
    const doc = {
      _id: new ObjectId(),
      owner_user_id: userId,
      name: input.name,
      status: WORKSPACE_STATUS.ACTIVE,
      created_at: now,
      updated_at: now,
      archived_at: null
    };
    await workspaceRepository.insert(doc);
    return serializeWorkspace(doc);
  }

  async function updateWorkspace(rawId, rawInput) {
    const id = parseObjectId(rawId, 'id');
    const input = validateWithSchema(updateWorkspaceSchema, rawInput);

    const existing = await workspaceRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_NOT_FOUND,
        statusCode: 404,
        message: 'Workspace not found'
      });
    }

    const updated = await workspaceRepository.updateById(id, {
      name: input.name,
      updated_at: new Date()
    });
    return serializeWorkspace(updated);
  }

  async function archiveWorkspace(rawId, { sessionId } = {}) {
    const id = parseObjectId(rawId, 'id');
    const initial = await workspaceRepository.findById(id);
    if (!initial) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_NOT_FOUND,
        statusCode: 404,
        message: 'Workspace not found'
      });
    }

    return withOwnerLifecycleLock(initial.owner_user_id, async () => {
      const existing = await workspaceRepository.findById(id);
      if (!existing) {
        throw new AppError({
          code: ERROR_CODES.WORKSPACE_NOT_FOUND,
          statusCode: 404,
          message: 'Workspace not found'
        });
      }

      if (existing.status === WORKSPACE_STATUS.ARCHIVED) {
        return serializeWorkspace(existing);
      }

      const activeCount = await workspaceRepository.countActive(existing.owner_user_id);
      if (activeCount <= 1) {
        throw new AppError({
          code: ERROR_CODES.LAST_ACTIVE_WORKSPACE,
          statusCode: 409,
          message: 'Cannot archive the last active workspace'
        });
      }

      const now = new Date();
      const workspaceRecords = await noteRepository.findByWorkspace(id);
      for (const rec of workspaceRecords) {
        noteService.assertEditingLock(rec, sessionId, now);
      }

      const updated = await workspaceRepository.updateById(id, {
        status: WORKSPACE_STATUS.ARCHIVED,
        archived_at: now,
        updated_at: now
      });

      // Cross-process safety check: never allow 0 active workspaces to remain
      const remainingActive = await workspaceRepository.countActive(existing.owner_user_id);
      if (remainingActive < 1) {
        await workspaceRepository.updateById(id, {
          status: WORKSPACE_STATUS.ACTIVE,
          archived_at: null,
          updated_at: new Date()
        });
        throw new AppError({
          code: ERROR_CODES.LAST_ACTIVE_WORKSPACE,
          statusCode: 409,
          message: 'Cannot archive the last active workspace'
        });
      }

      await noteRepository.clearLocksByWorkspace(id);
      return serializeWorkspace(updated);
    });
  }

  async function restoreWorkspace(rawId) {
    const id = parseObjectId(rawId, 'id');
    const existing = await workspaceRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_NOT_FOUND,
        statusCode: 404,
        message: 'Workspace not found'
      });
    }

    if (existing.status === WORKSPACE_STATUS.ACTIVE) {
      return serializeWorkspace(existing);
    }

    const updated = await workspaceRepository.updateById(id, {
      status: WORKSPACE_STATUS.ACTIVE,
      archived_at: null,
      updated_at: new Date()
    });
    return serializeWorkspace(updated);
  }

  async function getDeleteImpact(rawId) {
    const id = parseObjectId(rawId, 'id');
    const workspace = await workspaceRepository.findById(id);
    if (!workspace) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_NOT_FOUND,
        statusCode: 404,
        message: 'Workspace not found'
      });
    }

    const [
      noteListsCount,
      taskListsCount,
      recordsSummary,
      hasPendingOps,
      hasPendingDeletion,
      activeCount
    ] = await Promise.all([
      listRepository.countByWorkspace(LIST_KIND.NOTE, id),
      listRepository.countByWorkspace(LIST_KIND.TASK, id),
      noteRepository.countByWorkspaceGrouped(id),
      fileOperationRepository.hasActiveOperationsForWorkspace(id),
      noteRepository.hasPendingDeletionInWorkspace(id),
      workspaceRepository.countActive(workspace.owner_user_id)
    ]);

    const isLastActive = workspace.status === WORKSPACE_STATUS.ACTIVE && activeCount <= 1;

    return {
      workspace: serializeWorkspace(workspace),
      is_last_active: isLastActive,
      has_pending_operations: hasPendingOps || hasPendingDeletion,
      affected: {
        note_lists: noteListsCount,
        task_lists: taskListsCount,
        notes: recordsSummary.notes,
        tasks: recordsSummary.tasks,
        archived_records: recordsSummary.archived,
        total_records: recordsSummary.total
      }
    };
  }

  async function deleteWorkspace(rawId, rawInput = {}, { sessionId } = {}) {
    const id = parseObjectId(rawId, 'id');
    const input = validateWithSchema(deleteWorkspaceSchema, rawInput || {});

    if (input.confirm !== true) {
      throw new AppError({
        code: ERROR_CODES.CONFIRMATION_REQUIRED,
        statusCode: 400,
        message: 'Permanent deletion of a workspace requires explicit confirmation (confirm: true)'
      });
    }

    const initialWorkspace = await workspaceRepository.findById(id);
    if (!initialWorkspace) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_NOT_FOUND,
        statusCode: 404,
        message: 'Workspace not found'
      });
    }

    return withOwnerLifecycleLock(initialWorkspace.owner_user_id, async () => {
      const workspace = await workspaceRepository.findById(id);
      if (!workspace) {
        throw new AppError({
          code: ERROR_CODES.WORKSPACE_NOT_FOUND,
          statusCode: 404,
          message: 'Workspace not found'
        });
      }

      if (workspace.status === WORKSPACE_STATUS.ACTIVE) {
        const activeCount = await workspaceRepository.countActive(workspace.owner_user_id);
        if (activeCount <= 1) {
          throw new AppError({
            code: ERROR_CODES.LAST_ACTIVE_WORKSPACE,
            statusCode: 409,
            message: 'Cannot delete the last active workspace'
          });
        }
      }

    const [hasPendingOps, hasPendingDeletion] = await Promise.all([
      fileOperationRepository.hasActiveOperationsForWorkspace(id),
      noteRepository.hasPendingDeletionInWorkspace(id)
    ]);
    if (hasPendingOps || hasPendingDeletion) {
      throw new AppError({
        code: ERROR_CODES.PENDING_OPERATION_CONFLICT,
        statusCode: 409,
        message: 'Cannot delete workspace while critical operations are pending for it'
      });
    }

    // Pre-validate locks, transfer_items ownership/targets, and bulk transfer target BEFORE mutating anything
    const allWorkspaceRecords = await noteRepository.findByWorkspace(id);
    const recordMap = new Map(allWorkspaceRecords.map((rec) => [rec._id.toHexString(), rec]));
    const now = new Date();

    for (const rec of allWorkspaceRecords) {
      noteService.assertEditingLock(rec, sessionId, now);
    }

    if (input.transfer_items && input.transfer_items.length > 0) {
      const seenRecordIds = new Set();
      for (const transfer of input.transfer_items) {
        const recId = parseObjectId(transfer.record_id, 'record_id');
        const recHex = recId.toHexString();
        if (seenRecordIds.has(recHex)) {
          throw new AppError({
            code: ERROR_CODES.VALIDATION_ERROR,
            statusCode: 400,
            message: 'Duplicate record_id in transfer_items'
          });
        }
        seenRecordIds.add(recHex);

        const rec = recordMap.get(recHex);
        if (!rec) {
          throw new AppError({
            code: ERROR_CODES.WORKSPACE_MISMATCH,
            statusCode: 400,
            message: 'All transfer_items records must belong to the workspace being deleted'
          });
        }

        const targetWsId = parseObjectId(transfer.target_workspace_id, 'target_workspace_id');
        const targetListId =
          transfer.target_list_id === null ||
          transfer.target_list_id === undefined ||
          transfer.target_list_id === ''
            ? null
            : parseObjectId(transfer.target_list_id, 'target_list_id');
        if (targetWsId.equals(id)) {
          throw new AppError({
            code: ERROR_CODES.VALIDATION_ERROR,
            statusCode: 400,
            message: 'Cannot transfer items into the workspace being deleted'
          });
        }

        await noteService.validateTargetWorkspaceAndList({
          workspaceId: targetWsId,
          listId: targetListId,
          recordType: rec.type
        });
      }
    }

    let bulkTargetWsId = null;
    if (input.transfer_to_workspace_id) {
      bulkTargetWsId = parseObjectId(input.transfer_to_workspace_id, 'transfer_to_workspace_id');
      if (bulkTargetWsId.equals(id)) {
        throw new AppError({
          code: ERROR_CODES.VALIDATION_ERROR,
          statusCode: 400,
          message: 'transfer_to_workspace_id must be a different workspace'
        });
      }
      const targetWs = await workspaceRepository.findById(bulkTargetWsId);
      if (!targetWs) {
        throw new AppError({
          code: ERROR_CODES.WORKSPACE_NOT_FOUND,
          statusCode: 404,
          message: 'Target transfer workspace not found'
        });
      }
      if (targetWs.status === WORKSPACE_STATUS.ARCHIVED) {
        throw new AppError({
          code: ERROR_CODES.WORKSPACE_ARCHIVED,
          statusCode: 409,
          message: 'Cannot transfer items into an archived workspace'
        });
      }
    }

    // 1. Optional explicit per-item transfers before deletion
    let transferredCount = 0;
    if (input.transfer_items && input.transfer_items.length > 0) {
      const affectedSourceTaskListIds = new Set();
      const affectedTargetTaskListIds = new Set();
      let pendingRecoveryTargetListHex = null;
      try {
        for (const transfer of input.transfer_items) {
          const recIdHex = parseObjectId(transfer.record_id, 'record_id').toHexString();
          const rec = recordMap.get(recIdHex);
          const targetListHex =
            transfer.target_list_id === null ||
            transfer.target_list_id === undefined ||
            transfer.target_list_id === ''
              ? null
              : parseObjectId(transfer.target_list_id, 'target_list_id').toHexString();
          try {
            await noteService.moveRecord(
              transfer.record_id,
              {
                target_workspace_id: transfer.target_workspace_id,
                target_list_id: targetListHex
              },
              { sessionId, deferTaskListSync: true }
            );
          } catch (itemMoveErr) {
            if (
              rec?.type === RECORD_TYPE.TASK &&
              itemMoveErr?.code === ERROR_CODES.OPERATION_PENDING_RECOVERY
            ) {
              pendingRecoveryTargetListHex = targetListHex;
            }
            throw itemMoveErr;
          }
          if (rec?.type === RECORD_TYPE.TASK) {
            if (rec.list_id) affectedSourceTaskListIds.add(rec.list_id.toHexString());
            if (targetListHex) affectedTargetTaskListIds.add(targetListHex);
          }
          transferredCount += 1;
        }
      } catch (transferErr) {
        for (const listIdHex of affectedSourceTaskListIds) {
          await noteService
            .syncTaskListCompletion(parseObjectId(listIdHex, 'list_id'))
            .catch(() => {});
        }
        for (const listIdHex of affectedTargetTaskListIds) {
          // Do not mark a target task list completed while a PENDING MOVE targets it;
          // recovery will sync completion after finishing the pending move.
          if (listIdHex === pendingRecoveryTargetListHex) continue;
          await noteService
            .syncTaskListCompletion(parseObjectId(listIdHex, 'list_id'))
            .catch(() => {});
        }
        throw transferErr;
      }

      const allAffectedTaskListIds = new Set([
        ...affectedSourceTaskListIds,
        ...affectedTargetTaskListIds
      ]);
      for (const listIdHex of allAffectedTaskListIds) {
        await noteService.syncTaskListCompletion(parseObjectId(listIdHex, 'list_id'));
      }
    }

    // 2. Optional bulk transfer of remaining lists/items to another active workspace (with rollback on DB error)
    if (bulkTargetWsId) {
      const [noteLists, taskLists, remainingToTransfer] = await Promise.all([
        listRepository.findByWorkspace(LIST_KIND.NOTE, id),
        listRepository.findByWorkspace(LIST_KIND.TASK, id),
        noteRepository.findByWorkspace(id)
      ]);
      const eligibleRecords = remainingToTransfer.filter(
        (rec) => rec.status !== RECORD_STATUS.PENDING_DELETION
      );

      const movedNoteLists = [];
      const movedTaskLists = [];

      try {
        for (const nl of noteLists) {
          const nextPos = await listRepository.getNextPosition(LIST_KIND.NOTE, bulkTargetWsId);
          await listRepository.updateById(LIST_KIND.NOTE, nl._id, {
            workspace_id: bulkTargetWsId,
            position: nextPos,
            updated_at: now
          });
          movedNoteLists.push({ _id: nl._id, position: nl.position });
        }
        for (const tl of taskLists) {
          const nextPos = await listRepository.getNextPosition(LIST_KIND.TASK, bulkTargetWsId);
          await listRepository.updateById(LIST_KIND.TASK, tl._id, {
            workspace_id: bulkTargetWsId,
            position: nextPos,
            updated_at: now
          });
          movedTaskLists.push({ _id: tl._id, position: tl.position });
        }

        const recordIds = eligibleRecords.map((rec) => rec._id);
        await noteRepository.updateWorkspaceForRecords(recordIds, bulkTargetWsId, now);
        transferredCount += recordIds.length;
      } catch (transferErr) {
        // Roll back record and list ownership to prevent cross-workspace broken references
        await noteRepository
          .updateWorkspaceForRecords(
            eligibleRecords.map((rec) => rec._id),
            id,
            new Date()
          )
          .catch(() => {});
        for (const nl of movedNoteLists) {
          await listRepository
            .updateById(LIST_KIND.NOTE, nl._id, {
              workspace_id: id,
              position: nl.position,
              updated_at: new Date()
            })
            .catch(() => {});
        }
        for (const tl of movedTaskLists) {
          await listRepository
            .updateById(LIST_KIND.TASK, tl._id, {
              workspace_id: id,
              position: tl.position,
              updated_at: new Date()
            })
            .catch(() => {});
        }
        throw new AppError({
          code: ERROR_CODES.DB_OPERATION_FAILED,
          statusCode: 503,
          message: 'Workspace bulk transfer failed and was rolled back to preserve integrity'
        });
      }
    }

    // 3. Permanently delete all remaining records using strict FS-first order
    const remainingRecords = await noteRepository.findByWorkspace(id);
    let deletedRecordsCount = 0;
    for (const rec of remainingRecords) {
      await noteService.deleteRecord(
        rec._id.toHexString(),
        { confirm: true },
        { sessionId, skipConfirm: true }
      );
      deletedRecordsCount += 1;
    }

    // 4. Delete lists and finally workspace itself
    await listRepository.deleteByWorkspace(LIST_KIND.NOTE, id);
    await listRepository.deleteByWorkspace(LIST_KIND.TASK, id);
    await workspaceRepository.deleteById(id);

    return {
      deleted: true,
      id: id.toHexString(),
      transferred_records_count: transferredCount,
      deleted_records_count: deletedRecordsCount
    };
    });
  }

  return {
    listWorkspaces,
    getWorkspaceById,
    createWorkspace,
    updateWorkspace,
    archiveWorkspace,
    restoreWorkspace,
    getDeleteImpact,
    deleteWorkspace
  };
}
