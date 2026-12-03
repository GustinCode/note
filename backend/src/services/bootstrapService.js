import { ObjectId } from 'mongodb';
import {
  DEFAULT_USER_ID,
  DEFAULT_USER_NAME,
  DEFAULT_WORKSPACE_NAME,
  WORKSPACE_STATUS
} from '../models/constants.js';
import { MARKDOWN_TRANSCRIBER_DEFINITION } from './moduleService.js';

export function createBootstrapService({
  userRepository,
  workspaceRepository,
  moduleRepository,
  storageService,
  logger
}) {
  return {
    async initialize() {
      await storageService.ensureDirectories();

      const now = new Date();
      const user = await userRepository.upsertDefaultUser({
        id: DEFAULT_USER_ID,
        name: DEFAULT_USER_NAME,
        now
      });

      const activeCount = await workspaceRepository.countActive(DEFAULT_USER_ID);
      let defaultWorkspace = null;
      if (activeCount === 0) {
        defaultWorkspace = await workspaceRepository.insert({
          _id: new ObjectId(),
          owner_user_id: DEFAULT_USER_ID,
          name: DEFAULT_WORKSPACE_NAME,
          status: WORKSPACE_STATUS.ACTIVE,
          created_at: now,
          updated_at: now,
          archived_at: null
        });
        logger?.info('Created initial default workspace', {
          workspace_id: defaultWorkspace._id.toHexString(),
          owner_user_id: DEFAULT_USER_ID
        });
      }

      if (moduleRepository) {
        await moduleRepository.upsertBuiltInModule({
          ...MARKDOWN_TRANSCRIBER_DEFINITION,
          now
        });
      }

      return { user, defaultWorkspace };
    }
  };
}
