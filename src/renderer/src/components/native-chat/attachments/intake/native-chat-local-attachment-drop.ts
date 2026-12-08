import {
  readBrowserAttachmentFile,
  releaseBrowserAttachmentFiles
} from '@/lib/files/drop/browser-attachment-files'
import { chatImageAccess, userNamedFileAccess } from '@/lib/files/access/local-file-access'
import {
  nativeChatAttachmentOwnerChangedNotice,
  nativeChatAttachmentUnreadableNotice
} from './native-chat-attachment-notices'
import type { NativeChatAttachmentOwner } from '../uploads/native-chat-attachment-owner'
import {
  stageNativeChatDraftFile,
  startNativeChatStagedUploads
} from '../../drafts/native-chat-draft-attachment-staging'
import { structuredAgentSessionDraftScopeKey } from '../../drafts/native-chat-draft-scope'
import { isAgentInlineImagePath } from '../../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { isCommittedAgentSessionAttachmentPath } from '../../../../../../shared/agent-session/agent-session-attachments'
import { nativeChatPendingAttachmentScope } from '../chips/native-chat-pending-attachment-scopes'
import type {
  NativeChatAttachmentFocusOptions,
  NativeChatResolvedPathOptions
} from '../uploads/native-chat-resolved-path-ownership'
import type {
  NativeChatPendingAttachmentChips,
  NativeChatReservedAttachment
} from './native-chat-session-attachment-drop'

export async function attachNativeChatLocalAttachmentPaths(args: {
  reserved: NativeChatReservedAttachment[]
  owner: NativeChatAttachmentOwner
  draftScopeKey?: string
  chips: NativeChatPendingAttachmentChips
  options?: NativeChatAttachmentFocusOptions
  claimedPaths: Set<string>
  isAbandoned: () => boolean
  ownerStillCurrent: () => boolean
  attachResolvedPaths: (
    paths: string[],
    connectionId?: string | null,
    options?: NativeChatResolvedPathOptions
  ) => void
  setNotice: (notice: string | null) => void
}): Promise<void> {
  const {
    reserved,
    owner,
    draftScopeKey,
    chips,
    options,
    claimedPaths,
    isAbandoned,
    ownerStillCurrent,
    attachResolvedPaths,
    setNotice
  } = args
  const pending = [...reserved]
  try {
    if (pending.length === 0) {
      return
    }
    const readable: typeof pending = []
    for (const entry of pending) {
      if (isAbandoned()) {
        return
      }
      if (!ownerStillCurrent()) {
        setNotice(nativeChatAttachmentOwnerChangedNotice())
        return
      }
      try {
        if (!readBrowserAttachmentFile(entry.path)) {
          await window.api.fs.stat({ filePath: entry.path, access: userNamedFileAccess() })
        }
        readable.push(entry)
      } catch {
        // Skip unreadable paths, matching workspace composer drops.
        chips.drop(entry.chipId)
      }
    }
    if (isAbandoned()) {
      return
    }
    if (!ownerStillCurrent()) {
      setNotice(nativeChatAttachmentOwnerChangedNotice())
      return
    }
    if (readable.length === 0) {
      setNotice(nativeChatAttachmentUnreadableNotice())
      return
    }
    // Local structured chats must own their inline images: clipboard/temp sources vanish after restart.
    if (owner.kind === 'local' && owner.structuredSessionId) {
      const needsStore = readable.filter(
        ({ path }) =>
          isAgentInlineImagePath(path) && !isCommittedAgentSessionAttachmentPath(path)
      )
      if (needsStore.length > 0) {
        const { imported, failed } = await window.api.fs.importLocalChatAttachments({
          paths: needsStore.map(({ path }) => path),
          access: chatImageAccess()
        })
        const bySource = new Map(imported.map((entry) => [entry.sourcePath, entry.path]))
        for (const { sourcePath } of failed) {
          const entry = readable.find(({ path }) => path === sourcePath)
          if (entry) {
            chips.drop(entry.chipId)
          }
        }
        const remapped: typeof readable = []
        for (const entry of readable) {
          if (failed.some(({ sourcePath }) => sourcePath === entry.path)) {
            continue
          }
          remapped.push({
            ...entry,
            path: bySource.get(entry.path) ?? entry.path
          })
        }
        readable.length = 0
        readable.push(...remapped)
        if (readable.length === 0) {
          setNotice(nativeChatAttachmentUnreadableNotice())
          return
        }
      }
    }
    if (isAbandoned()) {
      return
    }
    if (!ownerStillCurrent()) {
      setNotice(nativeChatAttachmentOwnerChangedNotice())
      return
    }
    const prepared = pending.splice(0)
    const retainedPaths = new Set<string>()
    readable.forEach(({ path }) => claimedPaths.add(path))
    attachResolvedPaths(
      readable.map(({ path }) => path),
      undefined,
      {
        ...options,
        destinationIsCurrent: ownerStillCurrent,
        operation: {
          apply: (insertReferences) => {
            const completion = { focus: false, insertReferences }
            let attached = false
            const stagingScope =
              owner.kind === 'local'
                ? owner.stagingScope
                : owner.kind === 'runtime-session'
                  ? (draftScopeKey ?? structuredAgentSessionDraftScopeKey(owner.sessionId))
                  : undefined
            const uploads = new Map<string, string[]>()
            for (const { path, chipId } of readable) {
              const scope = stagingScope
                ? nativeChatPendingAttachmentScope(stagingScope, chipId)
                : null
              const retained = isAgentInlineImagePath(path)
                ? chips.resolve(chipId, path, undefined, completion)
                : chips.attachReferences([{ id: chipId, path }], completion)
              if (retained && scope) {
                retainedPaths.add(path)
                stageNativeChatDraftFile(scope, path)
                if (owner.kind === 'runtime-session') {
                  const batch = uploads.get(scope) ?? []
                  batch.push(path)
                  uploads.set(scope, batch)
                }
              }
              attached = retained || attached
            }
            if (owner.kind === 'runtime-session') {
              uploads.forEach((paths, s) => void startNativeChatStagedUploads(s, owner, paths))
            }
            return attached
          },
          cancel: () => {
            prepared.forEach(({ chipId }) => chips.drop(chipId))
            releaseBrowserAttachmentFiles(
              readable.filter(({ path }) => !retainedPaths.has(path)).map(({ path }) => path)
            )
          }
        }
      }
    )
  } catch {
    setNotice(nativeChatAttachmentUnreadableNotice())
  } finally {
    for (const { chipId } of pending) {
      chips.drop(chipId)
    }
  }
}
