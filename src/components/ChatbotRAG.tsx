import React, { useState, useRef, useEffect, useCallback } from 'react';
import localforage from 'localforage';
import type { AppMediaItem } from '../hooks/useUniversalGallery';
import type { ChatMessage, LocalRAGEngine } from '../lib/ragEngine';
import { Send, Bot, User, Sparkles, Trash2, Star, Lock, RotateCcw, Image as ImageIcon } from 'lucide-react';
import { MediaThumb } from './MediaThumb';

interface ChatbotRAGProps {
  ragEngine: LocalRAGEngine;
  onSelectMedia: (item: AppMediaItem) => void;
  onExecuteBatchTrash: (items: AppMediaItem[]) => void;
  onExecuteBatchStar: (items: AppMediaItem[]) => void;
  onExecuteBatchVault: (items: AppMediaItem[]) => void;
  onOpenSettings: () => void;
}

const CHAT_HISTORY_KEY = 'gallry_chat_history';

const WELCOME_MESSAGE: ChatMessage = {
  id: 'init-1',
  sender: 'assistant',
  text: 'Ragie active. Ask me to find photos by date ("August 2026"), folder, dominant color, or duplicates. You can also command me to delete or star matching results.',
  timestamp: Date.now(),
};

export const ChatbotRAG: React.FC<ChatbotRAGProps> = ({
  ragEngine,
  onSelectMedia,
  onExecuteBatchTrash,
  onExecuteBatchStar,
  onExecuteBatchVault,
  onOpenSettings,
}) => {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Load saved chat text (results are not saved to keep the history small).
  useEffect(() => {
    let cancelled = false;
    localforage.getItem<Array<Pick<ChatMessage, 'id' | 'sender' | 'text' | 'timestamp'>>>(CHAT_HISTORY_KEY)
      .then(saved => {
        if (cancelled) return;
        if (saved && saved.length > 0) setMessages(saved.slice(-100));
        setHistoryLoaded(true);
      })
      .catch(() => setHistoryLoaded(true));
    return () => { cancelled = true; };
  }, []);

  // Persist chat text.
  useEffect(() => {
    if (!historyLoaded) return;
    const plain = messages.slice(-100).map(m => ({ id: m.id, sender: m.sender, text: m.text, timestamp: m.timestamp }));
    localforage.setItem(CHAT_HISTORY_KEY, plain).catch(() => {});
  }, [messages, historyLoaded]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = useCallback((text: string) => {
    const userText = text.trim();
    if (!userText) return;

    const response = ragEngine.query(userText);
    const now = Date.now();
    const userMsg: ChatMessage = {
      id: `user-${now}`,
      sender: 'user',
      text: userText,
      timestamp: now,
    };
    const botMsg: ChatMessage = {
      id: `bot-${now + 1}`,
      sender: 'assistant',
      text: response.reply,
      timestamp: now + 1,
      matches: response.matches,
      executableCommand: response.executableCommand,
    };

    setMessages(prev => [...prev, userMsg, botMsg]);
    setInput('');

    if (response.executableCommand?.type === 'STATS_INTENT') {
      onOpenSettings();
    }
  }, [ragEngine, onOpenSettings]);

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage(input);
  };

  return (
    <div className="h-full flex flex-col justify-between bg-bgBase text-textMain pb-20">
      <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-4">
        {messages.map(msg => (
          <div key={msg.id} className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}>
            <div className="flex items-center gap-1.5 mb-1 text-[10px] font-bold text-textMuted uppercase tracking-wider">
              {msg.sender === 'assistant' ? <Bot className="w-3.5 h-3.5 text-accent" aria-hidden="true" /> : <User className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{msg.sender === 'assistant' ? 'Ragie' : 'User'}</span>
            </div>

            <div
              className={`p-3.5 rounded-2xl max-w-[88%] text-xs leading-relaxed font-medium shadow-sm ${
                msg.sender === 'user'
                  ? 'bg-accent text-white rounded-br-none'
                  : 'bg-bgCard border border-borderSubtle text-textMain rounded-bl-none'
              }`}
            >
              {msg.text}
            </div>

            {msg.executableCommand && msg.executableCommand.targetItems.length > 0 && (
              <div className="mt-2 flex gap-2 w-full max-w-[88%]">
                {msg.executableCommand.type === 'TRASH_INTENT' && (
                  <button
                    onClick={() => onExecuteBatchTrash(msg.executableCommand!.targetItems)}
                    className="flex-1 py-2 bg-red-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-transform"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> Confirm Trash ({msg.executableCommand.targetItems.length})
                  </button>
                )}
                {msg.executableCommand.type === 'STAR_INTENT' && (
                  <button
                    onClick={() => onExecuteBatchStar(msg.executableCommand!.targetItems)}
                    className="flex-1 py-2 bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-transform"
                  >
                    <Star className="w-3.5 h-3.5 fill-current" aria-hidden="true" /> Favorite All ({msg.executableCommand.targetItems.length})
                  </button>
                )}
                {msg.executableCommand.type === 'VAULT_INTENT' && (
                  <button
                    onClick={() => onExecuteBatchVault(msg.executableCommand!.targetItems)}
                    className="flex-1 py-2 bg-purple-600 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-transform"
                  >
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" /> Vault All ({msg.executableCommand.targetItems.length})
                  </button>
                )}
              </div>
            )}

            {msg.matches && msg.matches.length > 0 && (
              <div className="grid grid-cols-3 gap-2 mt-3 w-full max-w-[95%]">
                {msg.matches.map(item => (
                  <button
                    key={item.id}
                    onClick={() => onSelectMedia(item)}
                    aria-label={`Open ${item.name} from ${item.album}`}
                    className="aspect-square rounded-xl overflow-hidden bg-bgCard border border-borderSubtle relative cursor-pointer active:scale-95 transition-transform shadow-sm"
                  >
                    <MediaThumb item={item} />
                    <div className="absolute bottom-1 right-1 bg-black/75 backdrop-blur-md px-1.5 py-0.5 rounded text-[10px] text-white font-bold max-w-[90%] truncate">
                      {item.album}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      <div className="px-4 py-2 flex gap-2 overflow-x-auto no-scrollbar">
        <button
          onClick={() => sendMessage('Find duplicates')}
          className="px-3 py-1.5 bg-bgCard border border-borderSubtle rounded-full text-[10px] font-bold text-textMuted shrink-0 flex items-center gap-1 active:scale-95"
        >
          <Sparkles className="w-3 h-3 text-accent" aria-hidden="true" /> Find Duplicates
        </button>
        <button
          onClick={() => sendMessage('Trash heavy files >15MB')}
          className="px-3 py-1.5 bg-bgCard border border-borderSubtle rounded-full text-[10px] font-bold text-textMuted shrink-0 flex items-center gap-1 active:scale-95"
        >
          <Trash2 className="w-3 h-3 text-red-400" aria-hidden="true" /> Trash Heavy Files
        </button>
        <button
          onClick={() => sendMessage('Photos from August 2026')}
          className="px-3 py-1.5 bg-bgCard border border-borderSubtle rounded-full text-[10px] font-bold text-textMuted shrink-0 flex items-center gap-1 active:scale-95"
        >
          <ImageIcon className="w-3 h-3 text-accent" aria-hidden="true" /> August 2026
        </button>
        <button
          onClick={() => sendMessage('Reset context')}
          className="px-3 py-1.5 bg-bgCard border border-borderSubtle rounded-full text-[10px] font-bold text-textMuted shrink-0 flex items-center gap-1 active:scale-95"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" /> Clear Context
        </button>
      </div>

      <form onSubmit={handleSend} className="p-4 bg-bgCard border-t border-borderSubtle flex gap-2 items-center">
        <input
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          aria-label="Message Ragie"
          placeholder="Ask Ragie to find, delete, or filter..."
          className="flex-1 bg-bgBase border border-borderSubtle rounded-xl px-4 py-3 text-xs outline-none focus:border-accent text-textMain"
        />
        <button
          type="submit"
          aria-label="Send message"
          className="p-3 bg-accent text-white rounded-xl active:scale-95 transition-transform flex items-center justify-center shadow-md"
        >
          <Send className="w-4 h-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
};
