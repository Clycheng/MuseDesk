import type { Dispatch, KeyboardEvent, RefObject, SetStateAction } from 'react';
import { MentionMirrorTextarea } from '@/features/chat/MentionMirrorTextarea';
import { extractPastedFiles } from '@/features/composer/chatComposerHelpers';
import {
  COMPOSER_FILE_ACCEPT,
  resolveMentionQueryTransition,
} from '@/features/composer/chatComposerInputLogic';

export interface ComposerEditorBodyProps {
  fileInputRef: RefObject<HTMLInputElement | null>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  input: string;
  isGroup: boolean;
  groupMemberNames: string[];
  mentionOpen: boolean;
  placeholder: string;
  setInput: (v: string) => void;
  setMentionOpen: Dispatch<SetStateAction<boolean>>;
  setMentionQuery: (v: string) => void;
  setMentionIndex: Dispatch<SetStateAction<number>>;
  scrollToBottom: (smooth?: boolean) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
}

export function ComposerEditorBody({
  fileInputRef,
  textareaRef,
  input,
  isGroup,
  groupMemberNames,
  mentionOpen,
  placeholder,
  setInput,
  setMentionOpen,
  setMentionQuery,
  setMentionIndex,
  scrollToBottom,
  onAddFiles,
  onKeyDown,
}: ComposerEditorBodyProps) {
  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        accept={COMPOSER_FILE_ACCEPT}
        onChange={(e) => {
          if (e.target.files?.length) void onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <MentionMirrorTextarea
        textareaRef={textareaRef}
        rows={1}
        value={input}
        enabled={isGroup}
        memberNames={groupMemberNames}
        onFocus={() => {
          if (typeof window !== 'undefined' && window.innerWidth < 768 && typeof requestAnimationFrame !== 'undefined') {
            requestAnimationFrame(() => scrollToBottom(true));
          }
        }}
        onValueChange={(v, cursorPos) => {
          setInput(v);
          const next = resolveMentionQueryTransition({ mode: 'change', isGroup, mentionOpen, value: v, cursorPos });
          if (!next) return;
          setMentionOpen(next.open);
          if (next.query !== undefined) setMentionQuery(next.query);
          if (next.resetIndex) setMentionIndex(0);
        }}
        onSelectionChange={(cursorPos) => {
          const next = resolveMentionQueryTransition({ mode: 'selection', isGroup, mentionOpen, value: input, cursorPos });
          if (!next) return;
          if (next.open && next.query !== undefined) setMentionQuery(next.query);
          else setMentionOpen(false);
        }}
        onPaste={(e) => {
          const files = extractPastedFiles(e.clipboardData);
          if (files.length > 0) {
            e.preventDefault();
            void onAddFiles(files);
          }
        }}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
      />
    </>
  );
}
