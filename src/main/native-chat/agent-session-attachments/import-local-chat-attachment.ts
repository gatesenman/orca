import { copyFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import {
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  isCommittedAgentSessionAttachmentPath,
  sanitizeAgentSessionAttachmentName
} from '../../../shared/agent-session/agent-session-attachments'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import type { AgentSessionAttachmentStore } from './agent-session-attachment-store'
import { getAgentSessionAttachmentStore } from './agent-session-attachment-store-registry'

function overLimitMessage(name: string, size: number): string {
  return `'${name}' is ${size} bytes, over the ${AGENT_SESSION_ATTACHMENT_MAX_BYTES} byte chat attachment limit`
}

/** Copy a client-local image into the chat store so history survives temp/clipboard cleanup. */
export async function importAuthorizedPathIntoAgentSessionAttachmentStore(
  store: AgentSessionAttachmentStore,
  authorizedPath: string
): Promise<string> {
  if (isCommittedAgentSessionAttachmentPath(authorizedPath)) {
    return authorizedPath
  }
  const stats = await stat(windowsFsPath(authorizedPath))
  if (!stats.isFile()) {
    throw new Error('Cannot import a directory into the chat attachment store')
  }
  if (stats.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
    throw new Error(overLimitMessage(basename(authorizedPath), stats.size))
  }
  const name = sanitizeAgentSessionAttachmentName(basename(authorizedPath))
  return store.storeWith(name, (partPath) =>
    copyFile(windowsFsPath(authorizedPath), windowsFsPath(partPath))
  )
}

export type LocalChatAttachmentImportResult = {
  imported: { sourcePath: string; path: string }[]
  failed: { sourcePath: string; reason: string }[]
}

/** Import each path that is not already a committed store file; leave paths unchanged when the store is unavailable. */
export async function importLocalPathsIntoChatAttachmentStore(
  paths: readonly string[],
  resolvePath: (path: string) => Promise<string>,
  store: AgentSessionAttachmentStore | null = getAgentSessionAttachmentStore()
): Promise<LocalChatAttachmentImportResult> {
  const imported: LocalChatAttachmentImportResult['imported'] = []
  const failed: LocalChatAttachmentImportResult['failed'] = []
  if (!store) {
    for (const sourcePath of paths) {
      imported.push({ sourcePath, path: sourcePath })
    }
    return { imported, failed }
  }
  for (const sourcePath of paths) {
    try {
      const authorized = await resolvePath(sourcePath)
      const path = await importAuthorizedPathIntoAgentSessionAttachmentStore(store, authorized)
      imported.push({ sourcePath, path })
    } catch (error) {
      failed.push({
        sourcePath,
        reason: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return { imported, failed }
}
