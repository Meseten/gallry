import type { AppMediaItem } from '../hooks/useUniversalGallery';
import type { ProcessedMediaMeta } from '../workers/mediaProcessor.worker';

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: number;
  matches?: AppMediaItem[];
}

interface MediaDocument {
  item: AppMediaItem;
  tokens: Set<string>;
  month: string;
  year: string;
  dayOfWeek: string;
  timeOfDay: string;
  isDuplicate: boolean;
  isBurst: boolean;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const COLOR_KEYWORDS = ['red', 'blue', 'green', 'yellow', 'orange', 'purple', 'pink', 'black', 'white', 'gray', 'dark', 'bright', 'warm', 'cold', 'cyan', 'gold'];

// Conversational Intent Triggers
const FOLLOW_UP_KEYWORDS = ['these', 'those', 'them', 'only', 'filter', 'what', 'about', 'from'];
const IGNORE_WORDS = ['find', 'show', 'me', 'the', 'pictures', 'photos', 'videos', 'of', 'in', 'that', 'are', 'a', 'an'];

export class LocalRAGEngine {
  private documents: MediaDocument[] = [];
  private conversationalMemory: MediaDocument[] = []; // Stores context between messages

  public indexLibrary(items: AppMediaItem[], metaDataMap: Record<string, ProcessedMediaMeta>) {
    this.documents = items.map(item => {
      const date = new Date(item.lastModified);
      const hour = date.getHours();
      const month = MONTHS[date.getMonth()];
      const year = date.getFullYear().toString();
      const dayOfWeek = DAYS[date.getDay()];

      let timeOfDay = 'night';
      if (hour >= 5 && hour < 12) timeOfDay = 'morning';
      else if (hour >= 12 && hour < 17) timeOfDay = 'afternoon';
      else if (hour >= 17 && hour < 21) timeOfDay = 'evening';

      const albumTokens = item.album.toLowerCase().split(/[\s_-]+/);
      const idTokens = item.id.toLowerCase().split(/[\s_.-]+/);
      
      const meta = metaDataMap[item.id];

      const tokens = new Set<string>([
        item.type,
        item.album.toLowerCase(),
        month,
        year,
        dayOfWeek,
        timeOfDay,
        ...albumTokens,
        ...idTokens,
        item.size > 5 * 1024 * 1024 ? 'large' : 'small',
        item.size > 15 * 1024 * 1024 ? 'heavy' : 'light',
        ...(meta?.colors || []),
      ]);

      if (meta?.isDuplicate) tokens.add('duplicate');
      if (meta?.isBurst) tokens.add('burst');

      return { item, tokens, month, year, dayOfWeek, timeOfDay, isDuplicate: !!meta?.isDuplicate, isBurst: !!meta?.isBurst };
    });
  }

  public query(userInput: string): { reply: string; matches: AppMediaItem[] } {
    const rawTokens = userInput.toLowerCase().split(/[\s,?.!]+/).filter(Boolean);
    
    if (!rawTokens.length || !this.documents.length) {
      return { reply: 'Your media library is empty or no query was entered.', matches: [] };
    }

    // 1. Check for manual reset command
    if (rawTokens.includes('clear') || rawTokens.includes('reset') || (rawTokens.includes('start') && rawTokens.includes('over'))) {
      this.conversationalMemory = [];
      return { reply: 'Context cleared. What are we looking for next?', matches: [] };
    }

    // 2. Detect Conversational Intent (Is the user filtering previous results?)
    const isFollowUp = this.conversationalMemory.length > 0 && rawTokens.some(token => FOLLOW_UP_KEYWORDS.includes(token));
    
    // 3. Select the search pool (Search everything, or filter previous results)
    const searchPool = isFollowUp ? this.conversationalMemory : this.documents;

    // 4. Score the documents
    const matchedDocs = searchPool.map(doc => {
      let score = 0;
      let newMatches = 0;

      for (const token of rawTokens) {
        if (FOLLOW_UP_KEYWORDS.includes(token) || IGNORE_WORDS.includes(token)) continue;

        let matched = false;
        if (doc.tokens.has(token)) { score += 3; matched = true; }
        if (doc.item.album.toLowerCase().includes(token)) { score += 4; matched = true; }
        if (doc.month === token || doc.year === token) { score += 2; matched = true; }
        if (doc.timeOfDay === token || doc.dayOfWeek === token) { score += 2; matched = true; }
        if (token === 'duplicate' && doc.isDuplicate) { score += 5; matched = true; }
        if (token === 'burst' && doc.isBurst) { score += 5; matched = true; }
        if (COLOR_KEYWORDS.includes(token) && doc.tokens.has(token)) { score += 4; matched = true; }

        if (matched) newMatches++;
      }
      return { doc, score, newMatches };
    });

    // 5. Filter logic based on intent
    const filteredDocs = matchedDocs.filter(d => isFollowUp ? d.newMatches > 0 : d.score > 0);
    filteredDocs.sort((a, b) => b.score - a.score);
    
    const topMatches = filteredDocs.slice(0, 12).map(d => d.doc);

    // 6. Generate Contextual Reply
    if (!topMatches.length) {
      this.conversationalMemory = []; // Reset memory if a dead end is reached
      return {
        reply: isFollowUp 
          ? `None of those matched "${userInput}". I've cleared the context. Let's start a new search.`
          : `I searched through ${this.documents.length} files but found no matches for "${userInput}".`,
        matches: [],
      };
    }

    // 7. Update Memory for the next turn
    this.conversationalMemory = topMatches;

    const count = topMatches.length;
    const isSingular = count === 1;
    
    let reply = "";
    if (isFollowUp) {
      reply = `Filtered down to ${count} ${isSingular ? 'file' : 'files'}.`;
    } else {
      reply = `Found ${count} ${isSingular ? 'file' : 'files'} matching your request.`;
    }

    return { reply, matches: topMatches.map(d => d.item) };
  }
}