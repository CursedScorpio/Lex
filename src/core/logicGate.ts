/**
 * Smart Logic Gate (Stage 3)
 * Determines when the bot should respond to avoid unnecessary API calls
 */

import { Message, LogicGateResult } from '../types';
import { conversationHistory } from '../memory/shortTerm';
import { config } from '../config';
import { logger } from '../utils/logger';

const log = logger.withContext('LogicGate');

// Short utterances to ignore
const IGNORED_UTTERANCES = new Set([
  'ok', 'okay', 'k', 'cool', 'nice', 'yeah', 'yep', 'yup', 'nope', 'nah',
  'lol', 'haha', 'hmm', 'uh', 'um', 'ah', 'oh', 'wow', 'mhm', 'uh-huh',
]);

// Question indicators (multi-language)
const QUESTION_PATTERNS = [
  /\?$/,  // Ends with question mark
  /^(what|when|where|why|who|how|can|could|would|should|is|are|do|does|did)/i, // English
  /^(qu[eé]|c[oó]mo|cu[aá]ndo|d[oó]nde|qui[eé]n|por qu[eé])/i, // Spanish
  /^(quoi|comment|quand|où|qui|pourquoi)/i, // French
  /^(was|wann|wo|wer|warum|wie)/i, // German
];

/**
 * Smart Logic Gate
 * Implements the "Should I Respond?" decision logic
 */
export class LogicGate {
  private lastGreetingTime: Map<string, number> = new Map();
  private lastResponseTime: Map<string, number> = new Map();
  private greetingCooldownMs: number = 600000; // 10 minutes
  private botName: string;

  constructor() {
    this.botName = config.bot.name.toLowerCase();
    log.info('Logic gate initialized', { botName: this.botName });
  }

  /**
   * Main decision function: Should the bot respond?
   */
  shouldRespond(
    message: Message,
    guildId: string,
    event?: 'join' | 'message'
  ): LogicGateResult {
    // Rule 1: Direct mention (highest priority)
    const mentionResult = this.checkDirectMention(message);
    if (mentionResult.shouldRespond) {
      return mentionResult;
    }

    // Rule 2: User joined (with cooldown)
    if (event === 'join') {
      return this.checkJoinEvent(guildId, message.userId);
    }

    // Rule 3: Question with silence (contextual trigger)
    const questionResult = this.checkQuestion(message, guildId);
    if (questionResult.shouldRespond) {
      return questionResult;
    }

    // Rule 4: Ignore short utterances
    if (this.isIgnoredUtterance(message.text)) {
      return {
        shouldRespond: false,
        reason: 'Short utterance/filler word',
        confidence: 1.0,
        triggeredBy: 'none',
      };
    }

    // Rule 5: Contextual conversation (experimental - can be tuned)
    const contextResult = this.checkContextual(message, guildId);
    if (contextResult.shouldRespond) {
      return contextResult;
    }

    // Default: Don't respond
    return {
      shouldRespond: false,
      reason: 'No trigger conditions met',
      confidence: 0.5,
      triggeredBy: 'none',
    };
  }

  /**
   * Rule 1: Check for direct bot mention
   */
  private checkDirectMention(message: Message): LogicGateResult {
    const text = message.text.toLowerCase();
    const botNameMentioned = text.includes(this.botName);
    
    if (botNameMentioned) {
      log.info('Direct mention detected', { user: message.username });
      return {
        shouldRespond: true,
        reason: `Bot name "${this.botName}" mentioned`,
        confidence: 1.0,
        triggeredBy: 'mention',
      };
    }

    return {
      shouldRespond: false,
      reason: 'No direct mention',
      confidence: 0,
      triggeredBy: 'none',
    };
  }

  /**
   * Rule 2: Check join event (with cooldown)
   */
  private checkJoinEvent(guildId: string, userId: string): LogicGateResult {
    const lastGreeting = this.lastGreetingTime.get(`${guildId}:${userId}`) || 0;
    const timeSinceLastGreeting = Date.now() - lastGreeting;

    if (timeSinceLastGreeting > this.greetingCooldownMs) {
      this.lastGreetingTime.set(`${guildId}:${userId}`, Date.now());
      log.info('User joined (greeting cooldown satisfied)');
      
      return {
        shouldRespond: true,
        reason: 'User joined voice channel',
        confidence: 0.9,
        triggeredBy: 'join',
      };
    }

    return {
      shouldRespond: false,
      reason: `Greeting cooldown active (${Math.floor((this.greetingCooldownMs - timeSinceLastGreeting) / 1000)}s remaining)`,
      confidence: 0,
      triggeredBy: 'none',
    };
  }

  /**
   * Rule 3: Check if message is a question with silence
   */
  private checkQuestion(message: Message, guildId: string): LogicGateResult {
    const isQuestion = this.isQuestion(message.text);
    
    if (!isQuestion) {
      return {
        shouldRespond: false,
        reason: 'Not a question',
        confidence: 0,
        triggeredBy: 'none',
      };
    }

    // Check if there's been silence after the question
    const silenceDuration = config.audio.silenceDurationMs;
    const hasSilence = conversationHistory.hasSilenceFor(guildId, silenceDuration);

    if (hasSilence) {
      log.info('Question with silence detected', { user: message.username });
      return {
        shouldRespond: true,
        reason: 'Question followed by silence',
        confidence: 0.75,
        triggeredBy: 'question',
      };
    }

    return {
      shouldRespond: false,
      reason: 'Question without sufficient silence',
      confidence: 0.3,
      triggeredBy: 'none',
    };
  }

  /**
   * Rule 5: Check contextual triggers (experimental)
   */
  private checkContextual(message: Message, guildId: string): LogicGateResult {
    // Get recent conversation
    const recentMessages = conversationHistory.getRecent(guildId, 5);
    
    if (recentMessages.length < 2) {
      return {
        shouldRespond: false,
        reason: 'Not enough context',
        confidence: 0,
        triggeredBy: 'none',
      };
    }

    // Check if conversation seems directed at bot topic
    const hasSilence = conversationHistory.hasSilenceFor(guildId, config.audio.silenceDurationMs);
    const isTechQuestion = this.isTechRelated(message.text);

    if (isTechQuestion && hasSilence) {
      log.info('Contextual trigger: tech question with silence');
      return {
        shouldRespond: true,
        reason: 'Tech-related question with silence',
        confidence: 0.6,
        triggeredBy: 'contextual',
      };
    }

    return {
      shouldRespond: false,
      reason: 'No contextual triggers',
      confidence: 0,
      triggeredBy: 'none',
    };
  }

  /**
   * Check if text is a question
   */
  private isQuestion(text: string): boolean {
    for (const pattern of QUESTION_PATTERNS) {
      if (pattern.test(text)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Check if utterance should be ignored
   */
  private isIgnoredUtterance(text: string): boolean {
    const normalized = text.toLowerCase().trim();
    
    // Too short
    if (normalized.length < 3) {
      return true;
    }

    // In ignored list
    if (IGNORED_UTTERANCES.has(normalized)) {
      return true;
    }

    return false;
  }

  /**
   * Check if text is tech-related (simple heuristic)
   */
  private isTechRelated(text: string): boolean {
    const techKeywords = [
      'code', 'programming', 'software', 'app', 'website', 'bug', 'error',
      'server', 'database', 'api', 'docker', 'linux', 'python', 'javascript',
      'react', 'node', 'typescript', 'git', 'deploy', 'build',
    ];

    const lowerText = text.toLowerCase();
    return techKeywords.some(keyword => lowerText.includes(keyword));
  }

  /**
   * Update bot name (if changed dynamically)
   */
  setBotName(name: string): void {
    this.botName = name.toLowerCase();
    log.info('Bot name updated', { botName: this.botName });
  }

  /**
   * Set greeting cooldown duration
   */
  setGreetingCooldown(ms: number): void {
    this.greetingCooldownMs = ms;
    log.info('Greeting cooldown updated', { ms });
  }

  /**
   * Clear cooldowns (useful for testing)
   */
  clearCooldowns(): void {
    this.lastGreetingTime.clear();
    this.lastResponseTime.clear();
    log.info('All cooldowns cleared');
  }

  /**
   * Get gate statistics
   */
  getStats(): {
    botName: string;
    greetingCooldownMs: number;
    activeGreetingCooldowns: number;
  } {
    return {
      botName: this.botName,
      greetingCooldownMs: this.greetingCooldownMs,
      activeGreetingCooldowns: this.lastGreetingTime.size,
    };
  }
}

/**
 * Export singleton instance
 */
export const logicGate = new LogicGate();
