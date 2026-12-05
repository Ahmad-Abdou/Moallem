import React, { useEffect, useRef, useState } from 'react';
import {
  CHAT_MODELS,
  type BoardAttentionItem,
  type ChatAttachment,
  type ChatMessage,
  type ChatModelId,
  type VisualBoardScene,
} from '../shared/types';
import { MarkdownView } from './MarkdownView';
import { spokenNumbersToDigits } from '../shared/spokenNumbers';
import { AttentionChips } from '../board/VisualBoard';
import { Icon } from './Icon';

interface ChatPanelProps {
  messages: ChatMessage[];
  scenes: VisualBoardScene[];
  activeSceneId: string | null;
  selectedChatModel: ChatModelId;
  autoVisualInChat: boolean;
  voiceReplyInChat: boolean;
  liveStatus: 'idle' | 'connecting' | 'connected' | 'error';
  micMuted: boolean;
  liveTeacherTranscript: string;
  liveStudentTranscript: string;
  onChangeChatModel: (model: ChatModelId) => void;
  onToggleAutoVisual: (enabled: boolean) => void;
  onToggleVoiceReply: (enabled: boolean) => void;
  onSendMessage: (text: string, attachments?: ChatAttachment[]) => Promise<void> | void;
  onSpeakMessage: (messageId: string) => void;
  onSelectScene: (sceneId: string) => void;
  /** Board parts the student marked; they go with the next question. */
  attention?: BoardAttentionItem[];
  onClearAttention?: (itemId?: string) => void;
}

const CHAT_MODEL_LABELS: Record<ChatModelId, string> = {
  'gemini-4-neon': '4 Neon (Deep Reasoner)',
  'gemini-4-hydrogen': '4 Hydrogen (Fast)',
  'gemini-4-argon': '4 Argon (Balanced)',
};

function readFileAsAttachment(file: File): Promise<ChatAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      resolve({
        name: file.name || 'image.png',
        mimeType: file.type || 'image/png',
        dataBase64: base64,
        previewUrl: result,
      });
    };
    reader.onerror = () => reject(new Error('Failed to read image attachment'));
    reader.readAsDataURL(file);
  });
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  messages,
  scenes,
  activeSceneId,
  selectedChatModel,
  autoVisualInChat,
  voiceReplyInChat,
  liveStatus,
  micMuted,
  liveTeacherTranscript,
  liveStudentTranscript,
  onChangeChatModel,
  onToggleAutoVisual,
  onToggleVoiceReply,
  onSendMessage,
  onSpeakMessage,
  onSelectScene,
  attention,
  onClearAttention,
}) => {
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Keep conversation scrolled to the latest turn
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, liveTeacherTranscript, liveStudentTranscript]);

  // Auto-grow composer cleanly without showing a spurious scrollbar on short/placeholder text
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = '36px';
    const nextH = Math.min(ta.scrollHeight, 160);
    ta.style.height = `${Math.max(36, nextH)}px`;
    ta.style.overflowY = ta.scrollHeight > 160 ? 'auto' : 'hidden';
  }, [draft]);

  const handleFiles = async (files: FileList | File[]) => {
    setUploadError(null);
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (list.length === 0) {
      setUploadError('Only image files can be attached.');
      return;
    }

    const next: ChatAttachment[] = [];
    for (const file of list.slice(0, 4)) {
      if (file.size > 10 * 1024 * 1024) {
        setUploadError(`${file.name} exceeds 10 MB.`);
        continue;
      }
      try {
        next.push(await readFileAsAttachment(file));
      } catch {
        setUploadError(`Could not read ${file.name}.`);
      }
    }
    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next].slice(0, 4));
    }
  };

  const handleSubmit = async () => {
    const text = draft.trim();
    if ((!text && attachments.length === 0) || sending) return;

    const outgoingText = text || 'Please examine this image and help me understand it.';
    const outgoingAttachments = attachments.length > 0 ? [...attachments] : undefined;

    setDraft('');
    setAttachments([]);
    setUploadError(null);
    setSending(true);
    try {
      await onSendMessage(outgoingText, outgoingAttachments);
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.files;
    if (items && items.length > 0) {
      const images = Array.from(items).filter((f) => f.type.startsWith('image/'));
      if (images.length > 0) {
        e.preventDefault();
        void handleFiles(images);
      }
    }
  };

  const sceneTitleMap = new Map(scenes.map((s) => [s.id, s.title]));

  return (
    <section className="chat-panel" aria-label="Unified Tutor Conversation">
      <div className="chat-toolbar">
        <div className="chat-toolbar-left">
          <span className="chat-heading">Tutor Dialogue</span>
          <span className="chat-turn-count">{messages.length}</span>
        </div>

        <div className="chat-toolbar-controls">
          <label className="auto-visual-toggle" title="Automatically sketch a board visual when a reply explains a visual concept">
            <input
              type="checkbox"
              checked={autoVisualInChat}
              onChange={(e) => onToggleAutoVisual(e.target.checked)}
            />
            <span>Auto-visualize</span>
          </label>

          <select
            className="studio-select"
            value={selectedChatModel}
            onChange={(e) => onChangeChatModel(e.target.value as ChatModelId)}
            aria-label="Select chat model"
            title="Chat & reasoning model"
          >
            {CHAT_MODELS.map((m) => (
              <option key={m} value={m}>
                {CHAT_MODEL_LABELS[m] ?? m}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="chat-scroll" ref={scrollRef}>
        {messages.length === 0 && !liveStudentTranscript && !liveTeacherTranscript ? (
          <div className="chat-empty">
            <p className="chat-empty-title">Ask by typing or talking</p>
            <p className="chat-empty-body">
              Draw on the board, click parts of it or circle an area, then ask about them here.
            </p>
          </div>
        ) : (
          <div className="chat-messages">
            {messages.map((msg) => {
              const linkedTitle = msg.visualSceneId
                ? sceneTitleMap.get(msg.visualSceneId)
                : undefined;
              const isLinkedActive =
                Boolean(msg.visualSceneId) && msg.visualSceneId === activeSceneId;

              return (
                <article
                  key={msg.id}
                  className={`chat-bubble role-${msg.role} source-${msg.source}`}
                >
                  <div className="bubble-meta">
                    <span className="bubble-author">
                      {msg.role === 'user' ? 'You' : 'Tutor'}
                    </span>
                    <span className={`source-badge badge-${msg.source}`}>
                      {msg.source === 'voice' ? 'Voice' : 'Text'}
                    </span>
                    {msg.model && msg.role === 'assistant' && (
                      <span className="model-tag">
                        {msg.model.replace(/^gemini-/, '')}
                      </span>
                    )}
                    {msg.streaming && (
                      <span className="streaming-tag">thinking…</span>
                    )}
                  </div>

                  {msg.marks && msg.marks.length > 0 && (
                    <div className="bubble-marks" aria-label="Marked on the board">
                      {msg.marks.map((m, i) => (
                        <span key={`${msg.id}-mark-${i}`} className="bubble-mark">
                          <Icon name="my_location" className="ms-sm" />
                          {m}
                        </span>
                      ))}
                    </div>
                  )}

                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="bubble-attachments">
                      {msg.attachments.map((att, idx) => {
                        const src =
                          att.previewUrl ||
                          `data:${att.mimeType};base64,${att.dataBase64}`;
                        return (
                          <img
                            key={`${msg.id}-att-${idx}`}
                            src={src}
                            alt={att.name}
                            className="bubble-attachment-img"
                          />
                        );
                      })}
                    </div>
                  )}

                  <div className="bubble-content" dir="auto">
                    {msg.text ? (
                      <MarkdownView content={msg.text} />
                    ) : msg.streaming ? (
                      <span className="typing-placeholder">Formulating explanation…</span>
                    ) : null}
                  </div>

                  {(msg.visualSceneId ||
                    (msg.role === 'assistant' && !msg.streaming && msg.text.trim().length > 0)) && (
                    <div className="bubble-footer">
                      {msg.visualSceneId && (
                        <button
                          type="button"
                          className={`board-link-chip ${isLinkedActive ? 'is-active' : ''}`}
                          onClick={() => onSelectScene(msg.visualSceneId!)}
                        >
                          <span className="chip-icon" aria-hidden="true">◫</span>
                          <span>
                            {isLinkedActive
                              ? `On Board${linkedTitle ? `: ${linkedTitle}` : ''}`
                              : `View on Board${linkedTitle ? ` · ${linkedTitle}` : ''}`}
                          </span>
                        </button>
                      )}
                      {msg.role === 'assistant' && !msg.streaming && msg.text.trim().length > 0 && (
                        <button
                          type="button"
                          className="speak-msg-chip"
                          onClick={() => onSpeakMessage(msg.id)}
                          title="Have the tutor explain this reply aloud"
                        >
                          <span aria-hidden="true">🔊</span>
                          <span>Explain aloud</span>
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}

            {liveStudentTranscript && (
              <article className="chat-bubble role-user source-voice is-interim">
                <div className="bubble-meta">
                  <span className="bubble-author">You</span>
                  <span className="source-badge badge-voice">Voice · live</span>
                </div>
                <div className="bubble-content" dir="auto">{liveStudentTranscript}</div>
              </article>
            )}

            {liveTeacherTranscript && (
              <article className="chat-bubble role-assistant source-voice is-interim">
                <div className="bubble-meta">
                  <span className="bubble-author">Tutor</span>
                  <span className="source-badge badge-voice">Voice · live</span>
                </div>
                <div className="bubble-content" dir="auto">{spokenNumbersToDigits(liveTeacherTranscript)}</div>
              </article>
            )}
          </div>
        )}
      </div>

      <div className="chat-composer-wrap">
        {uploadError && (
          <div className="composer-error" role="alert">
            <span>{uploadError}</span>
            <button
              type="button"
              className="studio-btn-icon"
              onClick={() => setUploadError(null)}
              aria-label="Dismiss attachment warning"
            >
              ✕
            </button>
          </div>
        )}

        {attachments.length > 0 && (
          <div className="attachment-preview-row">
            {attachments.map((att, index) => (
              <div key={`${att.name}-${index}`} className="attachment-thumb">
                <img
                  src={att.previewUrl || `data:${att.mimeType};base64,${att.dataBase64}`}
                  alt={att.name}
                />
                <button
                  type="button"
                  className="attachment-remove"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((_, i) => i !== index))
                  }
                  aria-label={`Remove ${att.name}`}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="composer-mode-bar">
          <button
            type="button"
            className={`voice-reply-pill ${voiceReplyInChat ? 'is-on' : ''}`}
            aria-pressed={voiceReplyInChat}
            onClick={() => onToggleVoiceReply(!voiceReplyInChat)}
            title={
              voiceReplyInChat
                ? 'Typed/pasted text is explained aloud with live drawings. Click to switch to Text Only.'
                : 'Typed/pasted text replies in written chat only. Click to enable Speak & Draw.'
            }
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              {voiceReplyInChat ? (
                <>
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </>
              ) : (
                <line x1="22" y1="9" x2="16" y2="15" />
              )}
            </svg>
            <span>{voiceReplyInChat ? 'Speak & Draw' : 'Text Only'}</span>
          </button>

          <span className="composer-mode-hint">
            {liveStatus === 'connecting'
              ? 'Connecting voice…'
              : voiceReplyInChat && liveStatus === 'connected' && micMuted
                ? 'Speaker on · type or paste text'
                : voiceReplyInChat && liveStatus === 'connected' && !micMuted
                  ? 'Live voice & mic active'
                  : voiceReplyInChat
                    ? 'Paste text & Enter to hear + watch live'
                    : 'Text reply + live board'}
          </span>
        </div>

        {attention && attention.length > 0 && (
          <AttentionChips items={attention} onRemove={onClearAttention} className="is-composer" />
        )}
        <div className="chat-composer">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            onChange={(e) => {
              if (e.target.files) void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            className="composer-attach-btn"
            onClick={() => fileInputRef.current?.click()}
            title="Attach an image (homework photo, diagram, notes)"
            aria-label="Attach image"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>

          <textarea
            ref={textareaRef}
            className="composer-input"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              attention && attention.length > 0
                ? 'Ask about the marked parts…'
                : voiceReplyInChat
                ? 'Paste text or ask anything — tutor will speak & draw live…'
                : 'Ask anything or paste a problem…'
            }
            aria-label="Ask the tutor"
          />

          <button
            type="button"
            className={`composer-send-btn ${voiceReplyInChat ? 'is-voice' : ''}`}
            onClick={() => void handleSubmit()}
            disabled={sending || (!draft.trim() && attachments.length === 0)}
          >
            {voiceReplyInChat ? (
              <>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                </svg>
                <span>{sending ? 'Starting…' : 'Speak'}</span>
              </>
            ) : (
              <span>{sending ? 'Sending…' : 'Send'}</span>
            )}
          </button>
        </div>
      </div>
    </section>
  );
};
