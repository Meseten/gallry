import type { AppMediaItem } from '../hooks/useUniversalGallery';
import type { ProcessedMediaMeta } from '../workers/mediaProcessor.worker';

export type RagieCommandType = 'SEARCH' | 'TRASH_INTENT' | 'STAR_INTENT' | 'VAULT_INTENT' | 'STATS_INTENT' | 'CLEAR_MEMORY';

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: number;
  matches?: AppMediaItem[];
  executableCommand?: {
    type: RagieCommandType;
    targetItems: AppMediaItem[];
  };
}

interface MediaDocument {
  item: AppMediaItem;
  tokens: Set<string>;
  timestamp: number;
  exactDateString: string;
  day: number;
  monthIndex: number;
  monthName: string;
  year: number;
  dayOfWeek: string;
  timeOfDay: string;
  isDuplicate: boolean;
  isBurst: boolean;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_SHORT = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const COLOR_KEYWORDS = ['red', 'blue', 'green', 'yellow', 'orange', 'purple', 'pink', 'black', 'white', 'gray', 'dark', 'bright', 'warm', 'cold', 'cyan', 'gold'];

const GREETINGS = ['hi', 'hello', 'hey', 'good morning', 'good afternoon', 'good evening', 'sup', 'yo', 'who are you', 'what can you do', 'help'];
const TRASH_TRIGGER_WORDS = ['trash', 'delete', 'remove', 'clean', 'erase', 'destroy'];
const STAR_TRIGGER_WORDS = ['favorite', 'star', 'heart', 'save', 'bookmark'];
const VAULT_TRIGGER_WORDS = ['vault', 'lock', 'hide', 'encrypt', 'secure'];
const STATS_TRIGGER_WORDS = ['stats', 'statistics', 'storage', 'space', 'memory', 'usage', 'analytics', 'how many'];
const FOLLOW_UP_KEYWORDS = ['these', 'those', 'them', 'only', 'filter', 'what about', 'from those', 'and'];
const IGNORE_WORDS = ['find', 'show', 'me', 'the', 'pictures', 'photos', 'videos', 'of', 'in', 'that', 'are', 'a', 'an', 'files', 'please', 'all', 'look', 'for', 'from', 'with', 'on', 'at', 'by', 'to', 'my', 'and', 'or'];

// Intelligent Fuzzy String Comparison
function levenshteinDistance(a: string, b: string): number {
  const matrix = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) matrix[i][0] = i;
  for (let j = 0; j <= b.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }
  return matrix[a.length][b.length];
}

function isFuzzyMatch(word: string, target: string): boolean {
  // 1. Exact match is always true
  if (word === target) return true;
  
  // 2. Strict lockdown for tiny words (prevents profanity/gibberish hallucinations)
  if (word.length <= 3 || target.length <= 3) return false;
  
  // 3. Substring match (e.g. user types "screen", target is "screenshot")
  if (target.includes(word)) return true;

  // 4. Dynamic Typo Tolerance based on word length
  const distance = levenshteinDistance(word, target);
  if (word.length <= 5) return distance <= 1; // e.g. "blak" -> "black" (1 typo allowed)
  if (word.length <= 8) return distance <= 2; // e.g. "screnshot" -> "screenshot" (2 typos allowed)
  return distance <= 3;
}

export class LocalRAGEngine {
  private documents: MediaDocument[] = [];
  private conversationalMemory: MediaDocument[] = [];

  public indexLibrary(items: AppMediaItem[], metaDataMap: Record<string, ProcessedMediaMeta>, aiTags?: Record<string, string[]>) {
    this.documents = items.map(item => {
      const date = new Date(item.lastModified);
      const hour = date.getHours();
      const day = date.getDate();
      const monthIndex = date.getMonth();
      const monthName = MONTHS[monthIndex];
      const year = date.getFullYear();
      const dayOfWeek = DAYS[date.getDay()];
      const exactDateString = `${monthName} ${day} ${year}`;

      let timeOfDay = 'night';
      if (hour >= 5 && hour < 12) timeOfDay = 'morning';
      else if (hour >= 12 && hour < 17) timeOfDay = 'afternoon';
      else if (hour >= 17 && hour < 21) timeOfDay = 'evening';

      const albumTokens = item.album.toLowerCase().split(/[\s_-]+/);
      const idTokens = item.id.toLowerCase().split(/[\s_.-]+/);
      const meta = metaDataMap[item.id];

      const tagTokens = (aiTags?.[item.id] ?? []).flatMap(tag => [tag.toLowerCase(), ...tag.toLowerCase().split(/[\s_-]+/)]);

      const tokens = new Set<string>([
        item.type,
        item.album.toLowerCase(),
        ...tagTokens,
        monthName,
        MONTH_SHORT[monthIndex],
        year.toString(),
        dayOfWeek,
        timeOfDay,
        day.toString(),
        exactDateString,
        ...albumTokens,
        ...idTokens,
        item.size > 5 * 1024 * 1024 ? 'large' : 'small',
        item.size > 15 * 1024 * 1024 ? 'heavy' : 'light',
        ...(meta?.colors || []),
      ]);

      if (meta?.isDuplicate) tokens.add('duplicate');
      if (meta?.isBurst) tokens.add('burst');

      return {
        item,
        tokens,
        timestamp: item.lastModified,
        exactDateString,
        day,
        monthIndex,
        monthName,
        year,
        dayOfWeek,
        timeOfDay,
        isDuplicate: !!meta?.isDuplicate,
        isBurst: !!meta?.isBurst,
      };
    });
  }

  // Parses relative date ranges (today, yesterday, last week, 3 days ago)
  private parseTemporalRange(input: string): { start?: number; end?: number } | null {
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;

    if (input.includes('today')) {
      const start = new Date().setHours(0, 0, 0, 0);
      return { start, end: now };
    }
    if (input.includes('yesterday')) {
      const start = new Date(now - DAY_MS).setHours(0, 0, 0, 0);
      const end = new Date(now - DAY_MS).setHours(23, 59, 59, 999);
      return { start, end };
    }
    if (input.includes('this week')) {
      const start = now - 7 * DAY_MS;
      return { start, end: now };
    }
    if (input.includes('last week')) {
      const start = now - 14 * DAY_MS;
      const end = now - 7 * DAY_MS;
      return { start, end };
    }
    if (input.includes('this month')) {
      const start = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
      return { start, end: now };
    }
    if (input.includes('last month')) {
      const start = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1).getTime();
      const end = new Date(new Date().getFullYear(), new Date().getMonth(), 0).getTime();
      return { start, end };
    }

    const daysAgoMatch = input.match(/(\d+)\s+days?\s+ago/);
    if (daysAgoMatch) {
      const days = parseInt(daysAgoMatch[1], 10);
      const start = new Date(now - days * DAY_MS).setHours(0, 0, 0, 0);
      const end = new Date(now - days * DAY_MS).setHours(23, 59, 59, 999);
      return { start, end };
    }

    return null;
  }

  public query(userInput: string): { reply: string; matches: AppMediaItem[]; executableCommand?: { type: RagieCommandType; targetItems: AppMediaItem[] } } {
    const rawInput = userInput.trim().toLowerCase();
    const rawTokens = rawInput.split(/[\s,?.!]+/).filter(Boolean);

    if (!rawTokens.length || !this.documents.length) {
      return { reply: 'Your library is empty. Select a device folder to begin.', matches: [] };
    }

    // Greeting / help intent
    if (GREETINGS.some(g => rawInput === g || rawInput.startsWith(`${g} `) || rawInput === `can you help`)) {
      return {
        reply: 'I am Ragie, your offline gallery assistant. I can find files by folder, month, date, color, size, duplicates, or burst photos. Try "photos from August 2026", "large videos", "red photos", or "find duplicates". You can also say "delete these" or "star these" after a search.',
        matches: []
      };
    }

    if (rawTokens.includes('clear') || rawTokens.includes('reset') || rawInput.includes('start over')) {
      this.conversationalMemory = [];
      return { reply: 'Context reset. What would you like me to find?', matches: [] };
    }

    // Capture Stats/Analytics Intent
    if (STATS_TRIGGER_WORDS.some(w => rawInput.includes(w))) {
      return {
        reply: `You currently have ${this.documents.length} media items indexed. Opening your Intelligence Dashboard now.`,
        matches: [],
        executableCommand: { type: 'STATS_INTENT', targetItems: [] }
      };
    }

    // Command Intent Interception
    const isActionTrash = TRASH_TRIGGER_WORDS.some(w => rawTokens.includes(w));
    const isActionStar = STAR_TRIGGER_WORDS.some(w => rawTokens.includes(w));
    const isActionVault = VAULT_TRIGGER_WORDS.some(w => rawTokens.includes(w));

    if ((isActionTrash || isActionStar || isActionVault) && this.conversationalMemory.length > 0 && (rawTokens.includes('these') || rawTokens.includes('them') || rawTokens.includes('those') || rawTokens.includes('all') || rawTokens.length <= 3)) {
      const targetItems = this.conversationalMemory.map(d => d.item);
      const actionType = isActionTrash ? 'TRASH_INTENT' : isActionStar ? 'STAR_INTENT' : 'VAULT_INTENT';
      const verb = isActionTrash ? 'delete' : isActionStar ? 'favorite' : 'vault';
      return {
        reply: `Staged ${targetItems.length} items from your previous search to ${verb}. Tap below to confirm.`,
        matches: targetItems,
        executableCommand: { type: actionType, targetItems }
      };
    }

    const isFollowUp = this.conversationalMemory.length > 0 && rawTokens.some(token => FOLLOW_UP_KEYWORDS.includes(token));
    const searchPool = isFollowUp ? this.conversationalMemory : this.documents;
    const timeRange = this.parseTemporalRange(rawInput);

    const skipToken = (token: string) => FOLLOW_UP_KEYWORDS.includes(token) || TRASH_TRIGGER_WORDS.includes(token) || STAR_TRIGGER_WORDS.includes(token) || VAULT_TRIGGER_WORDS.includes(token) || IGNORE_WORDS.includes(token) || GREETINGS.includes(token);
    const contentTokens = rawTokens.filter(token => !skipToken(token));
    const dateTokens = rawTokens.filter(token => MONTHS.includes(token) || MONTH_SHORT.includes(token) || /^\d{4}$/.test(token));
    const requiredContent = Math.max(1, Math.ceil(contentTokens.length / 2));

    const scoredDocs = searchPool.map(doc => {
      let score = 0;
      let matchedAttributes = 0;
      let matchedContent = 0;
      const dateOk = dateTokens.every(token => doc.tokens.has(token));

      // 1. Time Range Verification
      if (timeRange) {
        if (timeRange.start && timeRange.end && doc.timestamp >= timeRange.start && doc.timestamp <= timeRange.end) {
          score += 40;
          matchedAttributes++;
        }
      }

      // 2. Exact Date String Match
      if (rawInput.includes(doc.exactDateString.toLowerCase())) {
        score += 50;
        matchedAttributes += 2;
      }

      // 3. Month & Year Verification (both month and year must match)
      const yearTokens = rawTokens.filter(t => /^\d{4}$/.test(t)).map(t => parseInt(t, 10));
      for (let i = 0; i < MONTHS.length; i++) {
        const monthMentioned = rawTokens.includes(MONTHS[i]) || rawTokens.includes(MONTH_SHORT[i]);
        if (!monthMentioned) continue;
        if (doc.monthIndex !== i) continue;
        if (yearTokens.length > 0 && !yearTokens.includes(doc.year)) continue;
        score += 30;
        matchedAttributes += 2;
      }

      // 4. Token & Smart Fuzzy Matching
      for (const token of rawTokens) {
        if (FOLLOW_UP_KEYWORDS.includes(token) || TRASH_TRIGGER_WORDS.includes(token) || STAR_TRIGGER_WORDS.includes(token) || VAULT_TRIGGER_WORDS.includes(token) || IGNORE_WORDS.includes(token) || GREETINGS.includes(token)) continue;

        if (COLOR_KEYWORDS.includes(token) && doc.tokens.has(token)) {
          score += 15;
          matchedAttributes++;
          matchedContent++;
          continue;
        }

        if (doc.tokens.has(token)) {
          score += 6;
          matchedAttributes++;
          matchedContent++;
        } else {
          for (const docToken of doc.tokens) {
            if (isFuzzyMatch(token, docToken)) {
              score += 4;
              matchedAttributes++;
              matchedContent++;
              break;
            }
          }
        }
      }

      return { doc, score, matchedAttributes, matchedContent, dateOk };
    });

    const results = scoredDocs
      .filter(d => d.score > 0 && d.matchedAttributes > 0 && d.matchedContent >= requiredContent && d.dateOk)
      .sort((a, b) => b.score - a.score)
      .map(d => d.doc);

    if (!results.length) {
      if (isFollowUp) {
        return {
          reply: `No files in the current selection matched "${userInput}". Kept previous context.`,
          matches: this.conversationalMemory.map(d => d.item),
        };
      }
      this.conversationalMemory = [];
      return {
        reply: `Ragie found 0 files matching "${userInput}". Try searching by folder name, month, exact date, or color.`,
        matches: [],
      };
    }

    this.conversationalMemory = results;
    const count = results.length;
    const plural = count === 1 ? 'file' : 'files';

    let reply: string;
    if (isFollowUp) {
      reply = `Filtered previous results down to ${count} ${plural}.`;
    } else {
      const albumsFound = Array.from(new Set(results.map(r => r.item.album))).slice(0, 3).join(', ');
      reply = `Located ${count} ${plural} across ${albumsFound}.`;
    }

    let executableCommand: { type: RagieCommandType; targetItems: AppMediaItem[] } | undefined;
    if (isActionTrash) executableCommand = { type: 'TRASH_INTENT', targetItems: results.map(d => d.item) };
    else if (isActionStar) executableCommand = { type: 'STAR_INTENT', targetItems: results.map(d => d.item) };
    else if (isActionVault) executableCommand = { type: 'VAULT_INTENT', targetItems: results.map(d => d.item) };

    return {
      reply,
      matches: results.map(d => d.item),
      executableCommand,
    };
  }
}