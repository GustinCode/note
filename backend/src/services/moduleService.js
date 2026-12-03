import { AppError, ERROR_CODES } from '../errors/AppError.js';
import {
  BUILT_IN_MODULES,
  DEFAULT_USER_ID,
  LIST_KIND,
  MODULE_STATUS,
  RECORD_STATUS,
  RECORD_TYPE
} from '../models/constants.js';
import {
  assertNoForbiddenStorageFields,
  importMarkdownSchema,
  parseObjectId,
  previewMarkdownImportSchema,
  updateModuleSchema,
  validateWithSchema
} from '../models/schemas.js';
import { parseMarkdownForTranscription } from './markdownTranscriber.js';

export const MARKDOWN_TRANSCRIBER_DEFINITION = Object.freeze({
  slug: BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER,
  name: 'Transcritor de Arquivo Markdown (.md)',
  description:
    'Transforma arquivos .md em uma nota consolidada com o nome do arquivo e, quando houver atividades, cria uma Lista de Tarefas com o mesmo nome, cria a nota de cada atividade e a converte em tarefa.',
  version: '1.0.0',
  capabilities: ['markdown_note_transcription', 'activity_to_task_conversion']
});

function serializeModule(doc) {
  if (!doc) return null;
  return {
    _id: doc._id.toHexString(),
    slug: doc.slug,
    name: doc.name,
    description: doc.description,
    version: doc.version,
    status: doc.status,
    capabilities: doc.capabilities ?? [],
    stats: {
      imports_count: doc.stats?.imports_count ?? 0,
      notes_created: doc.stats?.notes_created ?? 0,
      tasks_created: doc.stats?.tasks_created ?? 0,
      task_lists_created: doc.stats?.task_lists_created ?? 0
    },
    last_run_at: doc.last_run_at ?? null,
    created_at: doc.created_at,
    updated_at: doc.updated_at
  };
}

function serializeTaskList(doc) {
  if (!doc) return null;
  return {
    _id: doc._id.toHexString(),
    workspace_id: doc.workspace_id.toHexString(),
    kind: LIST_KIND.TASK,
    name: doc.name,
    status: doc.status,
    position: doc.position ?? 0,
    created_by: doc.created_by,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
    archived_at: doc.archived_at ?? null,
    completed_at: doc.completed_at ?? null
  };
}

function parseOptionalObjectId(raw, fieldName) {
  if (raw === null || raw === undefined || raw === '') return null;
  return parseObjectId(raw, fieldName);
}

export function createModuleService({
  userRepository,
  moduleRepository,
  listRepository,
  noteRepository,
  listService,
  noteService
}) {
  async function requireModule(slug) {
    const mod = await moduleRepository.findBySlug(slug);
    if (!mod) {
      throw new AppError({
        code: ERROR_CODES.MODULE_NOT_FOUND,
        statusCode: 404,
        message: `Module '${slug}' not found`
      });
    }
    return mod;
  }

  async function assertModuleEnabled(slug) {
    const mod = await requireModule(slug);
    if (mod.status !== MODULE_STATUS.ENABLED) {
      throw new AppError({
        code: ERROR_CODES.MODULE_DISABLED,
        statusCode: 409,
        message: `Module '${slug}' is currently disabled`
      });
    }
    return mod;
  }

  async function listModules() {
    const docs = await moduleRepository.findAll();
    return docs.map(serializeModule);
  }

  async function getModuleBySlug(rawSlug) {
    const slug = String(rawSlug ?? '').trim();
    const doc = await requireModule(slug);
    return serializeModule(doc);
  }

  async function updateModuleStatus(rawSlug, rawInput) {
    assertNoForbiddenStorageFields(rawInput);
    const slug = String(rawSlug ?? '').trim();
    await requireModule(slug);
    const input = validateWithSchema(updateModuleSchema, rawInput);
    const updated = await moduleRepository.updateStatus(slug, {
      status: input.status,
      now: new Date()
    });
    return serializeModule(updated);
  }

  async function previewMarkdownImport(rawInput) {
    assertNoForbiddenStorageFields(rawInput);
    await assertModuleEnabled(BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER);
    const input = validateWithSchema(previewMarkdownImportSchema, rawInput);
    const parsed = parseMarkdownForTranscription(input.content, {
      fileName: input.file_name
    });

    if (!parsed.will_create_note && parsed.activities_count === 0) {
      throw new AppError({
        code: ERROR_CODES.VALIDATION_ERROR,
        statusCode: 400,
        message: 'Markdown file does not contain any recognizable note or activity content'
      });
    }

    return parsed;
  }

  async function importMarkdownFile(
    rawInput,
    { userId = DEFAULT_USER_ID, sessionId, idempotencyKey } = {}
  ) {
    assertNoForbiddenStorageFields(rawInput);
    await assertModuleEnabled(BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER);
    const input = validateWithSchema(importMarkdownSchema, rawInput);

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

    const normalizedIdemKey =
      typeof idempotencyKey === 'string' && idempotencyKey.trim().length > 0
        ? idempotencyKey.trim()
        : null;

    if (normalizedIdemKey) {
      const cached = await moduleRepository.findCachedImport(
        BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER,
        normalizedIdemKey
      );
      if (cached) {
        return { result: cached, replayed: true };
      }
    }

    const workspaceId = parseObjectId(input.workspace_id, 'workspace_id');
    const noteListId = parseOptionalObjectId(input.note_list_id, 'note_list_id');

    await noteService.validateTargetWorkspaceAndList({
      workspaceId,
      listId: noteListId,
      recordType: RECORD_TYPE.NOTE
    });

    const parsed = parseMarkdownForTranscription(input.content, {
      fileName: input.file_name
    });

    if (!parsed.will_create_note && parsed.activities_count === 0) {
      throw new AppError({
        code: ERROR_CODES.VALIDATION_ERROR,
        statusCode: 400,
        message: 'Markdown file does not contain any recognizable note or activity content'
      });
    }

    const workspaceIdHex = workspaceId.toHexString();
    let mainNote = null;

    // 1. Transcribe note lines and extra Markdown into the main note named after the .md file
    if (parsed.will_create_note) {
      const { record } = await noteService.createRecord(
        {
          workspace_id: workspaceIdHex,
          list_id: noteListId ? noteListId.toHexString() : null,
          type: RECORD_TYPE.NOTE,
          title: parsed.base_name,
          content: parsed.note_preview.content
        },
        {
          userId,
          idempotencyKey: normalizedIdemKey ? `${normalizedIdemKey}:main-note` : undefined
        }
      );
      mainNote = record;
    }

    let taskList = null;
    const tasks = [];

    // 2. For activities: create Task List with .md file name -> create Note per activity -> convert Note to Task in that Task List
    if (parsed.activities.length > 0) {
      const createdTaskList = await listService.createList(
        LIST_KIND.TASK,
        {
          workspace_id: workspaceIdHex,
          name: parsed.base_name
        },
        { userId }
      );
      const taskListObjectId = parseObjectId(createdTaskList._id, 'task_list_id');

      const convertedEntries = [];
      try {
        for (let idx = 0; idx < parsed.activities.length; idx += 1) {
          const activity = parsed.activities[idx];

          // Step 2a: Create the note referring to the activity (writes .md file atomically)
          const { record: activityNote } = await noteService.createRecord(
            {
              workspace_id: workspaceIdHex,
              list_id: null,
              type: RECORD_TYPE.NOTE,
              title: activity.title,
              content: activity.content
            },
            {
              userId,
              idempotencyKey: normalizedIdemKey ? `${normalizedIdemKey}:activity:${idx}` : undefined
            }
          );

          // Step 2b: Convert that note into a task inside the newly created task list (preserving _id and .md file)
          const convertedTask = await noteService.convertRecord(
            activityNote._id,
            {
              target_type: RECORD_TYPE.TASK,
              target_list_id: createdTaskList._id
            },
            { sessionId }
          );

          convertedEntries.push({
            task: convertedTask,
            completed: activity.completed
          });
        }
      } catch (err) {
        if (convertedEntries.length === 0) {
          const itemsInList = await noteRepository.findByList(taskListObjectId);
          if (itemsInList.length === 0) {
            await listRepository.deleteById(LIST_KIND.TASK, taskListObjectId).catch(() => {});
          }
        }
        throw err;
      }

      // Step 2c: Apply completed state AFTER all tasks entered the task list so the list does not lock mid-import
      for (const entry of convertedEntries) {
        if (entry.completed) {
          const completedTask = await noteService.updateRecord(
            entry.task._id,
            { status: RECORD_STATUS.COMPLETED },
            { sessionId }
          );
          tasks.push(completedTask);
        } else {
          tasks.push(entry.task);
        }
      }

      const freshTaskListDoc = await listRepository.findById(LIST_KIND.TASK, taskListObjectId);
      taskList = freshTaskListDoc ? serializeTaskList(freshTaskListDoc) : createdTaskList;
    }

    const result = {
      module: BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER,
      source_file_name: parsed.source_file_name,
      base_name: parsed.base_name,
      main_note: mainNote,
      task_list: taskList,
      tasks,
      summary: {
        recognized_notes_count: parsed.note_preview.recognized_notes_count,
        note_created: Boolean(mainNote),
        task_list_created: Boolean(taskList),
        tasks_created_count: tasks.length,
        completed_tasks_count: tasks.filter((t) => t.status === RECORD_STATUS.COMPLETED).length
      }
    };

    await moduleRepository.recordImportSuccess(BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER, {
      notesCreated: mainNote ? 1 : 0,
      tasksCreated: tasks.length,
      taskListsCreated: taskList ? 1 : 0,
      idempotencyEntry: normalizedIdemKey
        ? {
            key: normalizedIdemKey,
            created_at: new Date(),
            result
          }
        : null,
      now: new Date()
    });

    return { result, replayed: false };
  }

  return {
    listModules,
    getModuleBySlug,
    updateModuleStatus,
    previewMarkdownImport,
    importMarkdownFile
  };
}
