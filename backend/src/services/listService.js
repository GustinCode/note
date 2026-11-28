import { ObjectId } from 'mongodb';
import { AppError, ERROR_CODES } from '../errors/AppError.js';
import {
  DEFAULT_USER_ID,
  LIST_KIND,
  NOTE_LIST_STATUS,
  RECORD_STATUS,
  TASK_LIST_STATUS,
  WORKSPACE_STATUS
} from '../models/constants.js';
import {
  createListSchema,
  deleteListSchema,
  listKindSchema,
  parseObjectId,
  reorderListsSchema,
  restoreTaskListSchema,
  updateListSchema,
  validateAllowedStringParam,
  validateWithSchema
} from '../models/schemas.js';

function serializeList(kind, doc) {
  if (!doc) return null;
  const base = {
    _id: doc._id.toHexString(),
    workspace_id: doc.workspace_id.toHexString(),
    kind,
    name: doc.name,
    status: doc.status,
    position: doc.position ?? 0,
    created_by: doc.created_by,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
    archived_at: doc.archived_at ?? null
  };
  if (kind === LIST_KIND.TASK) {
    base.completed_at = doc.completed_at ?? null;
  }
  return base;
}

export function createListService({
  userRepository,
  workspaceRepository,
  listRepository,
  noteRepository,
  fileOperationRepository,
  noteService
}) {
  function parseKind(rawKind) {
    return validateWithSchema(listKindSchema, rawKind);
  }

  async function assertWorkspaceActive(workspaceId, archivedMessage) {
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
        message: archivedMessage || 'Workspace is archived (read-only); restore the workspace first'
      });
    }
    return workspace;
  }

  async function listByWorkspace(rawKind, rawWorkspaceId, { status } = {}) {
    const kind = parseKind(rawKind);
    const workspaceId = parseObjectId(rawWorkspaceId, 'workspace_id');
    const allowedStatuses =
      kind === LIST_KIND.TASK ? Object.values(TASK_LIST_STATUS) : Object.values(NOTE_LIST_STATUS);
    const validatedStatus = validateAllowedStringParam(status, allowedStatuses, 'status');
    const workspace = await workspaceRepository.findById(workspaceId);
    if (!workspace) {
      throw new AppError({
        code: ERROR_CODES.WORKSPACE_NOT_FOUND,
        statusCode: 404,
        message: 'Workspace not found'
      });
    }

    const docs = await listRepository.findByWorkspace(kind, workspaceId, {
      status: validatedStatus
    });
    return docs.map((d) => serializeList(kind, d));
  }

  async function createList(rawKind, rawInput, { userId = DEFAULT_USER_ID } = {}) {
    const kind = parseKind(rawKind);
    const input = validateWithSchema(createListSchema, rawInput);
    const workspaceId = parseObjectId(input.workspace_id, 'workspace_id');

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

    await assertWorkspaceActive(
      workspaceId,
      'Cannot create a list inside an archived workspace'
    );

    const now = new Date();
    const position =
      input.position !== undefined
        ? input.position
        : await listRepository.getNextPosition(kind, workspaceId);

    const doc = {
      _id: new ObjectId(),
      workspace_id: workspaceId,
      name: input.name,
      status: kind === LIST_KIND.TASK ? TASK_LIST_STATUS.ACTIVE : NOTE_LIST_STATUS.ACTIVE,
      position,
      created_by: userId,
      created_at: now,
      updated_at: now,
      archived_at: null
    };
    if (kind === LIST_KIND.TASK) {
      doc.completed_at = null;
    }

    await listRepository.insert(kind, doc);
    return serializeList(kind, doc);
  }

  async function updateList(rawKind, rawId, rawInput) {
    const kind = parseKind(rawKind);
    const id = parseObjectId(rawId, 'id');
    const input = validateWithSchema(updateListSchema, rawInput);

    const existing = await listRepository.findById(kind, id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.LIST_NOT_FOUND,
        statusCode: 404,
        message: 'List not found'
      });
    }

    await assertWorkspaceActive(
      existing.workspace_id,
      'Cannot modify a list inside an archived workspace'
    );

    const update = { updated_at: new Date() };
    if (input.name !== undefined) update.name = input.name;
    if (input.position !== undefined) update.position = input.position;

    const updated = await listRepository.updateById(kind, id, update);
    return serializeList(kind, updated);
  }

  async function reorderLists(rawKind, rawInput) {
    const kind = parseKind(rawKind);
    const input = validateWithSchema(reorderListsSchema, rawInput);
    const workspaceId = parseObjectId(input.workspace_id, 'workspace_id');
    const orderedIds = input.ordered_ids.map((item) => parseObjectId(item, 'ordered_ids'));

    await assertWorkspaceActive(
      workspaceId,
      'Cannot reorder lists inside an archived workspace'
    );

    const seenHex = new Set();
    for (const id of orderedIds) {
      const hex = id.toHexString();
      if (seenHex.has(hex)) {
        throw new AppError({
          code: ERROR_CODES.VALIDATION_ERROR,
          statusCode: 400,
          message: 'Duplicate list IDs are not allowed in ordered_ids'
        });
      }
      seenHex.add(hex);
    }

    const existingLists = await listRepository.findByWorkspace(kind, workspaceId);
    const existingSet = new Set(existingLists.map((l) => l._id.toHexString()));
    for (const id of orderedIds) {
      if (!existingSet.has(id.toHexString())) {
        throw new AppError({
          code: ERROR_CODES.WORKSPACE_MISMATCH,
          statusCode: 400,
          message: 'One or more lists do not belong to the specified workspace'
        });
      }
    }

    // Append any remaining lists (e.g. hidden archived lists when caller submits a subset)
    // in their existing order so positions remain contiguous and collision-free (0..N-1).
    const remainingIds = existingLists
      .filter((l) => !seenHex.has(l._id.toHexString()))
      .map((l) => l._id);
    const completeOrderedIds = [...orderedIds, ...remainingIds];

    const updated = await listRepository.bulkUpdatePositions(kind, workspaceId, completeOrderedIds);
    return updated.map((d) => serializeList(kind, d));
  }

  async function archiveList(rawKind, rawId, { sessionId } = {}) {
    const kind = parseKind(rawKind);
    const id = parseObjectId(rawId, 'id');
    const existing = await listRepository.findById(kind, id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.LIST_NOT_FOUND,
        statusCode: 404,
        message: 'List not found'
      });
    }

    await assertWorkspaceActive(
      existing.workspace_id,
      'Cannot archive a list while its workspace is archived'
    );

    if (existing.status === NOTE_LIST_STATUS.ARCHIVED) {
      return serializeList(kind, existing);
    }

    const now = new Date();
    const listItems = await noteRepository.findByList(id);
    for (const item of listItems) {
      noteService.assertEditingLock(item, sessionId, now);
    }

    const updated = await listRepository.updateById(kind, id, {
      status: NOTE_LIST_STATUS.ARCHIVED,
      archived_at: now,
      updated_at: now
    });
    await noteRepository.clearLocksByList(id);
    return serializeList(kind, updated);
  }

  async function restoreList(rawKind, rawId, rawInput = {}, { sessionId } = {}) {
    const kind = parseKind(rawKind);
    const id = parseObjectId(rawId, 'id');
    const existing = await listRepository.findById(kind, id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.LIST_NOT_FOUND,
        statusCode: 404,
        message: 'List not found'
      });
    }

    await assertWorkspaceActive(
      existing.workspace_id,
      'Cannot restore a list while its workspace is archived; restore the workspace first'
    );

    if (existing.status !== NOTE_LIST_STATUS.ARCHIVED) {
      return serializeList(kind, existing);
    }

    const now = new Date();
    const update = {
      status: TASK_LIST_STATUS.ACTIVE,
      archived_at: null,
      updated_at: now
    };

    let shouldSyncCompletion = false;
    if (kind === LIST_KIND.TASK) {
      const options = validateWithSchema(restoreTaskListSchema, rawInput || {});
      if (options.reset_completed_tasks) {
        const listItems = await noteRepository.findByList(id);
        for (const item of listItems) {
          if (item.status === RECORD_STATUS.COMPLETED) {
            noteService.assertEditingLock(item, sessionId, now);
          }
        }
        await noteRepository.updateManyByList(
          id,
          { status: RECORD_STATUS.COMPLETED },
          { status: RECORD_STATUS.ACTIVE, completed_at: null, updated_at: now }
        );
        update.completed_at = null;
      } else {
        if (existing.completed_at) {
          update.status = TASK_LIST_STATUS.COMPLETED;
        }
        shouldSyncCompletion = true;
      }
    }

    const updated = await listRepository.updateById(kind, id, update);
    if (shouldSyncCompletion) {
      const synced = await noteService.syncTaskListCompletion(id);
      if (synced) {
        return serializeList(kind, synced);
      }
    }
    return serializeList(kind, updated);
  }

  async function reopenTaskList(rawId) {
    const id = parseObjectId(rawId, 'id');
    const existing = await listRepository.findById(LIST_KIND.TASK, id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.LIST_NOT_FOUND,
        statusCode: 404,
        message: 'Task list not found'
      });
    }

    await assertWorkspaceActive(
      existing.workspace_id,
      'Cannot reopen a task list while its workspace is archived'
    );

    if (existing.status === TASK_LIST_STATUS.ARCHIVED) {
      throw new AppError({
        code: ERROR_CODES.LIST_ARCHIVED,
        statusCode: 409,
        message: 'Archived task list must be restored before reopening'
      });
    }

    const updated = await listRepository.updateById(LIST_KIND.TASK, id, {
      status: TASK_LIST_STATUS.ACTIVE,
      completed_at: null,
      updated_at: new Date()
    });
    return serializeList(LIST_KIND.TASK, updated);
  }

  async function getDeleteImpact(rawKind, rawId) {
    const kind = parseKind(rawKind);
    const id = parseObjectId(rawId, 'id');
    const list = await listRepository.findById(kind, id);
    if (!list) {
      throw new AppError({
        code: ERROR_CODES.LIST_NOT_FOUND,
        statusCode: 404,
        message: 'List not found'
      });
    }

    const items = await noteRepository.findByList(id);
    const recordIds = items.map((item) => item._id);
    const hasPendingOps = await fileOperationRepository.hasActiveOperationsForRecords(recordIds);

    const pendingDeletionCount = items.filter(
      (i) => i.status === RECORD_STATUS.PENDING_DELETION
    ).length;

    return {
      list: serializeList(kind, list),
      affected_items_count: items.filter((i) => i.status !== RECORD_STATUS.PENDING_DELETION).length,
      pending_deletion_items_count: pendingDeletionCount,
      has_pending_operations: hasPendingOps || pendingDeletionCount > 0
    };
  }

  async function deleteList(rawKind, rawId, rawInput = {}, { sessionId } = {}) {
    const kind = parseKind(rawKind);
    const id = parseObjectId(rawId, 'id');
    const input = validateWithSchema(deleteListSchema, rawInput || {});

    if (input.confirm !== true) {
      throw new AppError({
        code: ERROR_CODES.CONFIRMATION_REQUIRED,
        statusCode: 400,
        message: 'Deleting a list requires explicit confirmation (confirm: true)'
      });
    }

    const list = await listRepository.findById(kind, id);
    if (!list) {
      throw new AppError({
        code: ERROR_CODES.LIST_NOT_FOUND,
        statusCode: 404,
        message: 'List not found'
      });
    }

    const items = await noteRepository.findByList(id);
    const recordIds = items.map((i) => i._id);
    const hasPendingOps = await fileOperationRepository.hasActiveOperationsForRecords(recordIds);
    const hasPendingDeletion = items.some((i) => i.status === RECORD_STATUS.PENDING_DELETION);
    if (hasPendingOps || hasPendingDeletion) {
      throw new AppError({
        code: ERROR_CODES.PENDING_OPERATION_CONFLICT,
        statusCode: 409,
        message: 'Cannot delete list while a pending operation involves one of its items'
      });
    }

    // Pre-check editing locks across ALL items before moving or deleting any item
    const now = new Date();
    for (const item of items) {
      noteService.assertEditingLock(item, sessionId, now);
    }

    let preservedCount = 0;
    let deletedItemsCount = 0;

    if (input.detach_items && input.preserve_to_list_id) {
      throw new AppError({
        code: ERROR_CODES.VALIDATION_ERROR,
        statusCode: 400,
        message: 'Cannot specify both preserve_to_list_id and detach_items'
      });
    }

    if (input.detach_items) {
      if (kind !== LIST_KIND.NOTE) {
        throw new AppError({
          code: ERROR_CODES.VALIDATION_ERROR,
          statusCode: 400,
          message: 'Only note lists support detaching items without a target list'
        });
      }
      const listWorkspace = await workspaceRepository.findById(list.workspace_id);
      if (!listWorkspace || listWorkspace.status === WORKSPACE_STATUS.ARCHIVED) {
        throw new AppError({
          code: ERROR_CODES.WORKSPACE_ARCHIVED,
          statusCode: 409,
          message: 'Cannot detach items inside an archived workspace'
        });
      }
      for (const item of items) {
        await noteService.moveRecord(
          item._id.toHexString(),
          {
            target_workspace_id: list.workspace_id.toHexString(),
            target_list_id: null
          },
          { sessionId, deferTaskListSync: true }
        );
        preservedCount += 1;
      }
    } else if (input.preserve_to_list_id) {
      const targetListId = parseObjectId(input.preserve_to_list_id, 'preserve_to_list_id');
      if (targetListId.equals(id)) {
        throw new AppError({
          code: ERROR_CODES.VALIDATION_ERROR,
          statusCode: 400,
          message: 'preserve_to_list_id must be a different list'
        });
      }

      const targetList = await listRepository.findById(kind, targetListId);
      if (!targetList) {
        throw new AppError({
          code: ERROR_CODES.LIST_NOT_FOUND,
          statusCode: 404,
          message: 'Target preservation list not found or incompatible with list type'
        });
      }
      if (targetList.status === NOTE_LIST_STATUS.ARCHIVED) {
        throw new AppError({
          code: ERROR_CODES.LIST_ARCHIVED,
          statusCode: 409,
          message: 'Cannot preserve items into an archived list'
        });
      }
      if (kind === LIST_KIND.TASK && targetList.status === TASK_LIST_STATUS.COMPLETED) {
        throw new AppError({
          code: ERROR_CODES.LIST_COMPLETED,
          statusCode: 409,
          message: 'Cannot preserve items into a completed task list until reopened'
        });
      }
      const targetWs = await workspaceRepository.findById(targetList.workspace_id);
      if (!targetWs || targetWs.status === WORKSPACE_STATUS.ARCHIVED) {
        throw new AppError({
          code: ERROR_CODES.WORKSPACE_ARCHIVED,
          statusCode: 409,
          message: 'Cannot preserve items into an archived workspace'
        });
      }

      try {
        for (const item of items) {
          await noteService.moveRecord(
            item._id.toHexString(),
            {
              target_workspace_id: targetList.workspace_id.toHexString(),
              target_list_id: targetList._id.toHexString()
            },
            { sessionId, deferTaskListSync: true }
          );
          preservedCount += 1;
        }
      } catch (moveErr) {
        if (kind === LIST_KIND.TASK && preservedCount > 0) {
          await noteService.syncTaskListCompletion(id).catch(() => {});
          // If the failed item queued a PENDING MOVE targeting targetList, avoid marking
          // targetList completed prematurely so recovery can validate and finish the move.
          if (moveErr?.code !== ERROR_CODES.OPERATION_PENDING_RECOVERY) {
            await noteService.syncTaskListCompletion(targetList._id).catch(() => {});
          }
        }
        throw moveErr;
      }

      if (kind === LIST_KIND.TASK && preservedCount > 0) {
        await noteService.syncTaskListCompletion(targetList._id);
      }
    } else {
      for (const item of items) {
        await noteService.deleteRecord(
          item._id.toHexString(),
          { confirm: true },
          { sessionId, skipConfirm: true }
        );
        deletedItemsCount += 1;
      }
    }

    await listRepository.deleteById(kind, id);
    return {
      deleted: true,
      id: id.toHexString(),
      kind,
      preserved_items_count: preservedCount,
      deleted_items_count: deletedItemsCount
    };
  }

  return {
    listByWorkspace,
    createList,
    updateList,
    reorderLists,
    archiveList,
    restoreList,
    reopenTaskList,
    getDeleteImpact,
    deleteList
  };
}
