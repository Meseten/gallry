import React, { useState, useRef, useEffect } from 'react';
import type { AppMediaItem } from '../hooks/useUniversalGallery';
import type { ChatMessage, LocalRAGEngine } from '../lib/ragEngine';
import { Send, Bot, User, Sparkles, Image as ImageIcon } from 'lucide-react';

interface ChatbotRAGProps {
  ragEngine: LocalRAGEngine;
  onSelectMedia: (item: AppMediaItem) => void;
}

export const ChatbotRAG: React.FC<ChatbotRAGProps> = ({ ragEngine, onSelectMedia }) => {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'init-1',
      sender: 'assistant',
      text: 'Ask me to locate any photo or video in your gallery. Try "videos in Camera", "heavy files", or "photos from August".',
      timestamp: Date.now(),
    },
  ]);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;

    const userText = input.trim();
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: userText,
      timestamp: Date.now(),
    };

    const { reply, matches } = ragEngine.query(userText);
    const botMsg: ChatMessage = {
      id: `bot-${Date.now() + 1}`,
      sender: 'assistant',
      text: reply,
      timestamp: Date.now() + 1,
      matches,
    };

    setMessages(prev => [...prev, userMsg, botMsg]);
    setInput('');
  };

  const handleQuickPrompt = (prompt: string) => {
    setInput(prompt);
  };

  return (
    <div className="h-full flex flex-col justify-between bg-bgBase text-textMain pb-20">
      <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-4">
        {messages.map(msg => (
          <div key={msg.id} className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}>
            <div className="flex items-center gap-1.5 mb-1 text-[10px] font-bold text-textMuted uppercase">
              {msg.sender === 'assistant' ? <Bot className="w-3.5 h-3.5 text-accent" /> : <User className="w-3.5 h-3.5" />}
              <span>{msg.sender === 'assistant' ? 'Gallry AI' : 'You'}</span>
            </div>
            <div
              className={`p-3.5 rounded-2xl max-w-[85%] text-xs leading-relaxed font-medium shadow-sm ${
                msg.sender === 'user'
                  ? 'bg-accent text-white rounded-br-none'
                  : 'bg-bgCard border border-borderSubtle text-textMain rounded-bl-none'
              }`}
            >
              {msg.text}
            </div>

            {msg.matches && msg.matches.length > 0 && (
              <div className="grid grid-cols-3 gap-2 mt-3 w-full max-w-[95%]">
                {msg.matches.map(item => {
                  const url = item.fallbackUrl || (item.file ? URL.createObjectURL(item.file) : '');
                  return (
                    <div
                      key={item.id}
                      onClick={() => onSelectMedia(item)}
                      className="aspect-square rounded-xl overflow-hidden bg-bgCard border border-borderSubtle relative cursor-pointer active:scale-95 transition-transform shadow-sm"
                    >
                      {item.type === 'video' ? (
                        <video src={url} className="w-full h-full object-cover" />
                      ) : (
                        <img src={url} className="w-full h-full object-cover" alt="" />
                      )}
                      <div className="absolute bottom-1 right-1 bg-black/70 backdrop-blur-md px-1.5 py-0.5 rounded text-[8px] text-white font-bold">
                        {item.album}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Suggested Quick Prompts */}
      <div className="px-4 py-2 flex gap-2 overflow-x-auto no-scrollbar">
        <button
          onClick={() => handleQuickPrompt('Videos in Camera')}
          className="px-3 py-1.5 bg-bgCard border border-borderSubtle rounded-full text-[10px] font-bold text-textMuted shrink-0 flex items-center gap-1 active:scale-95"
        >
          <Sparkles className="w-3 h-3 text-accent" /> Videos in Camera
        </button>
        <button
          onClick={() => handleQuickPrompt('Large heavy files')}
          className="px-3 py-1.5 bg-bgCard border border-borderSubtle rounded-full text-[10px] font-bold text-textMuted shrink-0 flex items-center gap-1 active:scale-95"
        >
          <ImageIcon className="w-3 h-3 text-accent" /> Heavy Files (&gt;15MB)
        </button>
        <button
          onClick={() => handleQuickPrompt('Morning photos')}
          className="px-3 py-1.5 bg-bgCard border border-borderSubtle rounded-full text-[10px] font-bold text-textMuted shrink-0 flex items-center gap-1 active:scale-95"
        >
          <Sparkles className="w-3 h-3 text-accent" /> Morning Photos
        </button>
      </div>

      {/* Input Box */}
      <form onSubmit={handleSend} className="p-4 bg-bgCard border-t border-borderSubtle flex gap-2 items-center">
        <input
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder="Describe what you are looking for..."
          className="flex-1 bg-bgBase border border-borderSubtle rounded-xl px-4 py-3 text-xs outline-none focus:border-accent text-textMain"
        />
        <button
          type="submit"
          className="p-3 bg-accent text-white rounded-xl active:scale-95 transition-transform flex items-center justify-center shadow-md"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};