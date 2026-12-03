import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { AppError, ERROR_CODES } from '../errors/AppError.js';
import {
  FORBIDDEN_CLIENT_STORAGE_FIELDS,
  LIST_KIND,
  MODULE_STATUS,
  RECORD_STATUS,
  RECORD_TYPE
} from './constants.js';

export function parseObjectId(raw, fieldName = 'id') {
  if (raw instanceof ObjectId) return raw;
  if (typeof raw !== 'string' || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    throw new AppError({
      code: ERROR_CODES.INVALID_ID,
      statusCode: 400,
      message: `Invalid ObjectId for field '${fieldName}'`,
      details: { field: fieldName }
    });
  }
  return new ObjectId(raw);
}

export function assertNoForbiddenStorageFields(payload, depth = 0) {
  if (!payload || typeof payload !== 'object' || depth > 4) return;
  if (Array.isArray(payload)) {
    for (const item of payload) {
      assertNoForbiddenStorageFields(item, depth + 1);
    }
    return;
  }
  for (const field of FORBIDDEN_CLIENT_STORAGE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      throw new AppError({
        code: ERROR_CODES.FORBIDDEN_FIELD,
        statusCode: 400,
        message: `Client is not allowed to specify storage field '${field}'`,
        details: { field }
      });
    }
  }
  for (const value of Object.values(payload)) {
    if (value && typeof value === 'object') {
      assertNoForbiddenStorageFields(value, depth + 1);
    }
  }
}

export function validateAllowedStringParam(raw, allowedValues, fieldName) {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string' || !allowedValues.includes(raw)) {
    throw new AppError({
      code: ERROR_CODES.VALIDATION_ERROR,
      statusCode: 400,
      message: `Invalid value for '${fieldName}'; allowed values: ${allowedValues.join(', ')}`,
      details: { field: fieldName }
    });
  }
  return raw;
}

export function validateWithSchema(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError({
      code: ERROR_CODES.VALIDATION_ERROR,
      statusCode: 400,
      message: 'Validation failed',
      details: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message
      }))
    });
  }
  return result.data;
}

const nonEmptyTrimmedString = z
  .string({ required_error: 'Value must be a string' })
  .trim()
  .min(1, 'Cannot be empty')
  .max(200, 'Maximum length is 200 characters');

export const createWorkspaceSchema = z.object({
  name: nonEmptyTrimmedString
});

export const updateWorkspaceSchema = z.object({
  name: nonEmptyTrimmedString
});

export const deleteWorkspaceSchema = z.object({
  confirm: z.boolean().optional(),
  transfer_to_workspace_id: z.string().optional(),
  transfer_items: z
    .array(
      z.object({
        record_id: z.string(),
        target_workspace_id: z.string(),
        target_list_id: z.string().nullable().optional()
      })
    )
    .optional()
});

export const listKindSchema = z.enum([LIST_KIND.NOTE, LIST_KIND.TASK]);

export const createListSchema = z.object({
  workspace_id: z.string(),
  name: nonEmptyTrimmedString,
  position: z.number().int().min(0).optional()
});

export const updateListSchema = z
  .object({
    name: nonEmptyTrimmedString.optional(),
    position: z.number().int().min(0).optional()
  })
  .refine((data) => data.name !== undefined || data.position !== undefined, {
    message: 'At least one field (name or position) must be provided'
  });

export const reorderListsSchema = z.object({
  workspace_id: z.string(),
  ordered_ids: z.array(z.string()).min(1)
});

export const deleteListSchema = z.object({
  confirm: z.boolean().optional(),
  preserve_to_list_id: z.string().optional(),
  detach_items: z.boolean().optional()
});

export const restoreTaskListSchema = z.object({
  reset_completed_tasks: z.boolean().optional().default(false)
});

export const createRecordSchema = z.object({
  workspace_id: z.string(),
  list_id: z.string().nullable().optional(),
  type: z.enum([RECORD_TYPE.NOTE, RECORD_TYPE.TASK]),
  title: nonEmptyTrimmedString,
  content: z.string().optional().default(''),
  status: z.enum([RECORD_STATUS.ACTIVE, RECORD_STATUS.COMPLETED]).optional()
});

export const updateRecordSchema = z
  .object({
    title: nonEmptyTrimmedString.optional(),
    content: z.string().optional(),
    status: z.enum([RECORD_STATUS.ACTIVE, RECORD_STATUS.COMPLETED]).optional()
  })
  .refine(
    (data) =>
      data.title !== undefined || data.content !== undefined || data.status !== undefined,
    {
      message: 'At least one updatable field (title, content, or status) must be provided'
    }
  );

export const convertRecordSchema = z.object({
  target_type: z.enum([RECORD_TYPE.NOTE, RECORD_TYPE.TASK]),
  target_list_id: z.string().nullable().optional()
});

export const moveRecordSchema = z.object({
  target_workspace_id: z.string(),
  target_list_id: z.string().nullable().optional()
});

export const deleteRecordSchema = z.object({
  confirm: z.boolean().optional()
});

export const updateModuleSchema = z.object({
  status: z.enum([MODULE_STATUS.ENABLED, MODULE_STATUS.DISABLED])
});

export const previewMarkdownImportSchema = z.object({
  file_name: z
    .string({ required_error: 'File name must be a string' })
    .trim()
    .min(1, 'File name cannot be empty')
    .max(255, 'File name maximum length is 255 characters'),
  content: z.string({ required_error: 'Markdown content must be a string' })
});

export const importMarkdownSchema = z.object({
  workspace_id: z.string(),
  note_list_id: z.string().nullable().optional(),
  file_name: z
    .string({ required_error: 'File name must be a string' })
    .trim()
    .min(1, 'File name cannot be empty')
    .max(255, 'File name maximum length is 255 characters'),
  content: z.string({ required_error: 'Markdown content must be a string' })
});
