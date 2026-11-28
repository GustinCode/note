import crypto from 'node:crypto';
import { AppError, ERROR_CODES } from '../errors/AppError.js';
import {
  FILE_OP_STATUS,
  FILE_OP_TYPE,
  LIST_KIND,
  RECORD_STATUS,
  RECORD_TYPE
} from '../models/constants.js';
import { parseObjectId, validateAllowedStringParam } from '../models/schemas.js';

export function createRecoveryService({
  workspaceRepository,
  listRepository,
  noteRepository,
  fileOperationRepository,
  storageService,
  noteService,
  config,
  logger
}) {
  const workerId = `worker-${crypto.randomUUID().slice(0, 8)}`;
  let intervalHandle = null;
  let runningSweep = false;

  function computeNextRetryAt(attempts) {
    const delay = config.recoveryBaseDelayMs * Math.pow(2, Math.max(0, attempts - 1));
    return new Date(Date.now() + delay);
  }

  async function processSingleOperation(op) {
    try {
      if (op.type === FILE_OP_TYPE.DELETE) {
        const storageKey = op.payload?.storage_key;
        if (!op.payload?.file_deleted && storageKey) {
          await storageService.deleteFileAndVerify(storageKey);
          await fileOperationRepository.updateById(op._id, {
            'payload.file_deleted': true,
            updated_at: new Date()
          });
        }
        await noteRepository.deleteById(op.record_id);
        if (op.payload?.type === RECORD_TYPE.TASK && op.payload?.list_id) {
          try {
            await noteService.syncTaskListCompletion(parseObjectId(op.payload.list_id, 'list_id'));
          } catch {
            // list might have been deleted
          }
        }
      } else if (op.type === FILE_OP_TYPE.CREATE) {
        if (op.payload?.compensation_delete_file && op.payload?.storage_key) {
          await storageService.deleteFileAndVerify(op.payload.storage_key);
        } else {
          // If record wasn't persisted and no content payload is queued, ensure no orphan file remains
          const existing = await noteRepository.findById(op.record_id);
          if (!existing && op.payload?.storage_key) {
            await storageService.deleteFileAndVerify(op.payload.storage_key);
          }
        }
      } else if (op.type === FILE_OP_TYPE.UPDATE) {
        if (op.payload?.metadata_update) {
          const currentRecord = await noteRepository.findById(op.record_id);
          if (!currentRecord || currentRecord.status === RECORD_STATUS.PENDING_DELETION) {
            // Superseded by deletion; do not resurrect or overwrite pending_deletion
          } else {
            const metaUpdate = op.payload.metadata_update;
            const currentUpdatedAt = currentRecord.updated_at
              ? new Date(currentRecord.updated_at).getTime()
              : 0;
            const opCreatedAt = op.created_at ? new Date(op.created_at).getTime() : 0;
            const expectedChecksum = metaUpdate.content_file?.checksum;
            const storageKey = op.payload?.storage_key || currentRecord.content_file?.storage_key;

            let diskMatchesOp = true;
            if (expectedChecksum && storageKey) {
              const verification = await storageService.verifyFileExists(storageKey, {
                expectedChecksum
              });
              diskMatchesOp = verification.exists && verification.valid;
            }

            if (diskMatchesOp && currentUpdatedAt <= opCreatedAt) {
              await noteRepository.updateById(op.record_id, metaUpdate);
              if (
                currentRecord.type === RECORD_TYPE.TASK &&
                metaUpdate.status !== undefined &&
                currentRecord.list_id
              ) {
                try {
                  await noteService.syncTaskListCompletion(currentRecord.list_id);
                } catch {
                  // list might have been deleted
                }
              }
            } else {
              logger?.info('Skipping stale UPDATE recovery op superseded by newer edit', {
                operation_id: op._id.toHexString(),
                record_id: op.record_id?.toHexString()
              });
            }
          }
        }
      } else if (op.type === FILE_OP_TYPE.MOVE) {
        if (
          op.payload?.target_workspace_id &&
          Object.prototype.hasOwnProperty.call(op.payload, 'target_list_id')
        ) {
          const currentRecord = await noteRepository.findById(op.record_id);
          if (currentRecord && currentRecord.status !== RECORD_STATUS.PENDING_DELETION) {
            const targetWorkspaceId = parseObjectId(
              op.payload.target_workspace_id,
              'target_workspace_id'
            );
            const targetListId = op.payload.target_list_id
              ? parseObjectId(op.payload.target_list_id, 'target_list_id')
              : null;
            const sameList =
              (currentRecord.list_id === null && targetListId === null) ||
              (currentRecord.list_id != null &&
                targetListId != null &&
                currentRecord.list_id.equals(targetListId));
            const alreadyMoved =
              currentRecord.workspace_id.equals(targetWorkspaceId) && sameList;

            if (!alreadyMoved) {
              await noteService.validateTargetWorkspaceAndList({
                workspaceId: targetWorkspaceId,
                listId: targetListId,
                recordType: currentRecord.type
              });
              await noteRepository.updateById(op.record_id, {
                workspace_id: targetWorkspaceId,
                list_id: targetListId,
                updated_at: new Date()
              });
              if (currentRecord.type === RECORD_TYPE.TASK) {
                try {
                  if (op.payload.source_list_id) {
                    await noteService.syncTaskListCompletion(
                      parseObjectId(op.payload.source_list_id, 'source_list_id')
                    );
                  }
                } catch {
                  // source list might have been deleted
                }
                if (targetListId) {
                  try {
                    await noteService.syncTaskListCompletion(targetListId);
                  } catch {
                    // ignore
                  }
                }
              }
            }
          }
        }
      }

      await fileOperationRepository.updateById(op._id, {
        status: FILE_OP_STATUS.COMPLETED,
        last_error: null,
        lock_owner: null,
        locked_until: null,
        completed_at: new Date(),
        updated_at: new Date()
      });

      logger?.info('Recovered pending file operation', {
        operation_id: op._id.toHexString(),
        type: op.type,
        record_id: op.record_id?.toHexString()
      });
      return { status: 'completed', operation_id: op._id.toHexString() };
    } catch (err) {
      const maxAttempts = op.max_attempts ?? config.recoveryMaxAttempts;
      const exhausted = op.attempts >= maxAttempts;
      const nextStatus = exhausted ? FILE_OP_STATUS.FAILED : FILE_OP_STATUS.PENDING;

      await fileOperationRepository.updateById(op._id, {
        status: nextStatus,
        last_error: err?.message || 'Recovery attempt failed',
        lock_owner: null,
        locked_until: null,
        next_retry_at: exhausted ? op.next_retry_at : computeNextRetryAt(op.attempts),
        updated_at: new Date()
      });

      logger?.warn('File operation recovery attempt failed', {
        operation_id: op._id.toHexString(),
        type: op.type,
        attempts: op.attempts,
        max_attempts: maxAttempts,
        final_status: nextStatus,
        error: err?.message
      });

      return { status: nextStatus, operation_id: op._id.toHexString(), error: err?.message };
    }
  }

  async function processPendingOperations({ maxBatch = 25, now = new Date() } = {}) {
    if (runningSweep) {
      return { processed: 0, results: [], skipped: true };
    }
    runningSweep = true;
    const results = [];
    try {
      for (let i = 0; i < maxBatch; i += 1) {
        const claimed = await fileOperationRepository.claimNextPending({
          workerId,
          now
        });
        if (!claimed) break;
        const result = await processSingleOperation(claimed);
        results.push(result);
      }
      return { processed: results.length, results, skipped: false };
    } finally {
      runningSweep = false;
    }
  }

  async function retryOperation(rawOpId) {
    const id = parseObjectId(rawOpId, 'id');
    const existing = await fileOperationRepository.findById(id);
    if (!existing) {
      throw new AppError({
        code: ERROR_CODES.NOT_FOUND,
        statusCode: 404,
        message: 'File operation not found'
      });
    }
    if (
      existing.status !== FILE_OP_STATUS.FAILED &&
      existing.status !== FILE_OP_STATUS.PENDING
    ) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STATE_TRANSITION,
        statusCode: 409,
        message: `Cannot retry an operation in '${existing.status}' status`
      });
    }
    const reset = await fileOperationRepository.resetFailedToPending(id, new Date());
    if (!reset) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STATE_TRANSITION,
        statusCode: 409,
        message: 'Operation state changed and can no longer be retried'
      });
    }
    return processPendingOperations({ maxBatch: 10, now: new Date() });
  }

  async function listOperations({ status } = {}) {
    const validatedStatus = validateAllowedStringParam(
      status,
      Object.values(FILE_OP_STATUS),
      'status'
    );
    const ops = await fileOperationRepository.findAll({ status: validatedStatus });
    return ops.map((op) => ({
      _id: op._id.toHexString(),
      operation_key: op.operation_key,
      type: op.type,
      record_id: op.record_id?.toHexString?.() ?? null,
      workspace_id: op.workspace_id?.toHexString?.() ?? null,
      status: op.status,
      attempts: op.attempts,
      max_attempts: op.max_attempts,
      last_error: op.last_error ?? null,
      next_retry_at: op.next_retry_at,
      created_at: op.created_at,
      updated_at: op.updated_at,
      completed_at: op.completed_at ?? null
    }));
  }

  // Non-destructive diagnostics (Section 10.6 & 18.3): NEVER auto-deletes data!
  async function runDiagnostics({ staleThresholdMs = config.recoveryStaleOpMs } = {}) {
    const [
      { markdownFiles, tempFiles },
      allDocs,
      staleOrFailedOps,
      allWorkspaces,
      allNoteLists,
      allTaskLists
    ] = await Promise.all([
      storageService.listNoteFiles(),
      noteRepository.findAll({}),
      fileOperationRepository.findStaleOrFailed(new Date(Date.now() - staleThresholdMs)),
      workspaceRepository ? workspaceRepository.findAll({}) : Promise.resolve(null),
      listRepository ? listRepository.findAll(LIST_KIND.NOTE) : Promise.resolve(null),
      listRepository ? listRepository.findAll(LIST_KIND.TASK) : Promise.resolve(null)
    ]);

    const fileSet = new Set(markdownFiles);
    const dbKeySet = new Set();
    const missingFiles = [];
    const pendingDeletionRecords = [];
    const brokenReferences = [];

    const checkRefIntegrity = Boolean(allWorkspaces && allNoteLists && allTaskLists);
    const wsSet = checkRefIntegrity
      ? new Set(allWorkspaces.map((ws) => ws._id.toHexString()))
      : null;
    const noteListMap = checkRefIntegrity
      ? new Map(allNoteLists.map((l) => [l._id.toHexString(), l.workspace_id.toHexString()]))
      : null;
    const taskListMap = checkRefIntegrity
      ? new Map(allTaskLists.map((l) => [l._id.toHexString(), l.workspace_id.toHexString()]))
      : null;

    if (checkRefIntegrity) {
      for (const nl of allNoteLists) {
        const wsHex = nl.workspace_id?.toHexString?.();
        if (!wsHex || !wsSet.has(wsHex)) {
          brokenReferences.push({
            entity: 'note_list',
            id: nl._id.toHexString(),
            workspace_id: wsHex ?? null,
            reason: 'missing_workspace'
          });
        }
      }
      for (const tl of allTaskLists) {
        const wsHex = tl.workspace_id?.toHexString?.();
        if (!wsHex || !wsSet.has(wsHex)) {
          brokenReferences.push({
            entity: 'task_list',
            id: tl._id.toHexString(),
            workspace_id: wsHex ?? null,
            reason: 'missing_workspace'
          });
        }
      }
    }

    for (const doc of allDocs) {
      const key = doc.content_file?.storage_key;
      if (key) dbKeySet.add(key);

      if (doc.status === RECORD_STATUS.PENDING_DELETION) {
        pendingDeletionRecords.push({
          record_id: doc._id.toHexString(),
          storage_key: key,
          updated_at: doc.updated_at
        });
        continue;
      }

      if (!key || !fileSet.has(key)) {
        missingFiles.push({
          record_id: doc._id.toHexString(),
          workspace_id: doc.workspace_id.toHexString(),
          title: doc.title,
          type: doc.type,
          storage_key: key ?? null
        });
      }

      if (checkRefIntegrity) {
        const docWsHex = doc.workspace_id?.toHexString?.();
        const docListHex = doc.list_id ? doc.list_id.toHexString() : null;
        if (!docWsHex || !wsSet.has(docWsHex)) {
          brokenReferences.push({
            entity: doc.type,
            id: doc._id.toHexString(),
            workspace_id: docWsHex ?? null,
            list_id: docListHex,
            reason: 'missing_workspace'
          });
        } else if (doc.type === RECORD_TYPE.TASK && !docListHex) {
          brokenReferences.push({
            entity: doc.type,
            id: doc._id.toHexString(),
            workspace_id: docWsHex,
            list_id: null,
            reason: 'task_without_list'
          });
        } else if (docListHex) {
          const expectedMap = doc.type === RECORD_TYPE.TASK ? taskListMap : noteListMap;
          const oppositeMap = doc.type === RECORD_TYPE.TASK ? noteListMap : taskListMap;
          const listWsHex = expectedMap.get(docListHex);
          if (!listWsHex) {
            brokenReferences.push({
              entity: doc.type,
              id: doc._id.toHexString(),
              workspace_id: docWsHex,
              list_id: docListHex,
              reason: oppositeMap.has(docListHex) ? 'list_type_mismatch' : 'missing_list'
            });
          } else if (listWsHex !== docWsHex) {
            brokenReferences.push({
              entity: doc.type,
              id: doc._id.toHexString(),
              workspace_id: docWsHex,
              list_id: docListHex,
              reason: 'workspace_mismatch'
            });
          }
        }
      }
    }

    const orphanFiles = markdownFiles.filter((key) => !dbKeySet.has(key));

    const summary = {
      healthy:
        orphanFiles.length === 0 &&
        missingFiles.length === 0 &&
        tempFiles.length === 0 &&
        staleOrFailedOps.length === 0 &&
        pendingDeletionRecords.length === 0 &&
        brokenReferences.length === 0,
      checked_at: new Date().toISOString(),
      counts: {
        orphan_files: orphanFiles.length,
        missing_files: missingFiles.length,
        abandoned_temp_files: tempFiles.length,
        stale_or_failed_operations: staleOrFailedOps.length,
        pending_deletion_records: pendingDeletionRecords.length,
        broken_references: brokenReferences.length
      },
      orphan_files: orphanFiles,
      missing_files: missingFiles,
      abandoned_temp_files: tempFiles,
      pending_deletion_records: pendingDeletionRecords,
      broken_references: brokenReferences,
      stale_or_failed_operations: staleOrFailedOps.map((op) => ({
        _id: op._id.toHexString(),
        type: op.type,
        record_id: op.record_id?.toHexString?.() ?? null,
        status: op.status,
        attempts: op.attempts,
        max_attempts: op.max_attempts,
        last_error: op.last_error,
        created_at: op.created_at,
        updated_at: op.updated_at
      }))
    };

    return summary;
  }

  function startBackgroundWorker() {
    if (intervalHandle) return;
    intervalHandle = setInterval(() => {
      processPendingOperations().catch((err) => {
        logger?.error('Background recovery sweep failed', { error: err?.message });
      });
    }, config.recoveryIntervalMs);
    if (typeof intervalHandle.unref === 'function') {
      intervalHandle.unref();
    }
  }

  function stopBackgroundWorker() {
    if (intervalHandle) {
      clearInterval(intervalHandle);
      intervalHandle = null;
    }
  }

  return {
    processPendingOperations,
    retryOperation,
    listOperations,
    runDiagnostics,
    startBackgroundWorker,
    stopBackgroundWorker
  };
}
