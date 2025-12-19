/**
 * Short-term conversation memory
 * Maintains recent message history per guild
 */

import { Message } from '../types';
import { config } from '../config';
import { logger } from '../utils/logger';

const log = logger.withContext('ShortTermMemory');

/**
 * Conversation History Manager
 * Stores recent messages in memory for context
 */
export class ConversationHistory {
  private history: Map<string, Message[]> = new Map();
  private maxMessages: number;

  constructor(maxMessages: number = config.memory.maxConversationHistory) {
    this.maxMessages = maxMessages;
    log.info('Conversation history initialized', { maxMessages });
  }

  /**
   * Add a message to conversation history
   */
  addMessage(guildId: string, message: Message): void {
    if (!this.history.has(guildId)) {
      this.history.set(guildId, []);
    }

    const messages = this.history.get(guildId)!;
    messages.push(message);

    // Keep only the most recent N messages
    if (messages.length > this.maxMessages) {
      messages.shift();
    }

    log.debug(`Message added to history for guild ${guildId}`, {
      totalMessages: messages.length,
      user: message.username,
    });
  }

  /**
   * Get recent messages for a guild
   */
  getRecent(guildId: string, count?: number): Message[] {
    const messages = this.history.get(guildId) || [];
    
    if (count && count < messages.length) {
      return messages.slice(-count);
    }
    
    return [...messages];
  }

  /**
   * Get all messages for a user in a guild
   */
  getUserMessages(guildId: string, userId: string): Message[] {
    const messages = this.history.get(guildId) || [];
    return messages.filter(msg => msg.userId === userId);
  }

  /**
   * Get messages since a specific timestamp
   */
  getMessagesSince(guildId: string, timestamp: number): Message[] {
    const messages = this.history.get(guildId) || [];
    return messages.filter(msg => msg.timestamp >= timestamp);
  }

  /**
   * Get the last message from a specific user
   */
  getLastUserMessage(guildId: string, userId: string): Message | null {
    const messages = this.history.get(guildId) || [];
    const userMessages = messages.filter(msg => msg.userId === userId);
    return userMessages.length > 0 ? userMessages[userMessages.length - 1] : null;
  }

  /**
   * Get the last message in the conversation
   */
  getLastMessage(guildId: string): Message | null {
    const messages = this.history.get(guildId) || [];
    return messages.length > 0 ? messages[messages.length - 1] : null;
  }

  /**
   * Check if there's been silence for a duration
   */
  hasSilenceFor(guildId: string, durationMs: number): boolean {
    const lastMessage = this.getLastMessage(guildId);
    if (!lastMessage) return true;

    const timeSinceLastMessage = Date.now() - lastMessage.timestamp;
    return timeSinceLastMessage >= durationMs;
  }

  /**
   * Get conversation statistics
   */
  getStats(guildId: string): {
    totalMessages: number;
    uniqueUsers: number;
    languages: string[];
    timeSpan: number;
  } {
    const messages = this.history.get(guildId) || [];
    
    const uniqueUsers = new Set(messages.map(m => m.userId)).size;
    const languages = [...new Set(messages.map(m => m.language))];
    const timeSpan = messages.length > 1 
      ? messages[messages.length - 1].timestamp - messages[0].timestamp 
      : 0;

    return {
      totalMessages: messages.length,
      uniqueUsers,
      languages,
      timeSpan,
    };
  }

  /**
   * Clear history for a guild
   */
  clear(guildId: string): void {
    const messageCount = this.history.get(guildId)?.length || 0;
    this.history.delete(guildId);
    log.info(`Cleared history for guild ${guildId}`, { messageCount });
  }

  /**
   * Clear history for a specific user in a guild
   */
  clearUser(guildId: string, userId: string): void {
    const messages = this.history.get(guildId);
    if (!messages) return;

    const beforeCount = messages.length;
    const filtered = messages.filter(msg => msg.userId !== userId);
    this.history.set(guildId, filtered);

    const removedCount = beforeCount - filtered.length;
    log.info(`Cleared user history`, { guildId, userId, removedCount });
  }

  /**
   * Clear all history
   */
  clearAll(): void {
    const guildCount = this.history.size;
    this.history.clear();
    log.info('Cleared all conversation history', { guildCount });
  }

  /**
   * Get total message count across all guilds
   */
  getTotalMessageCount(): number {
    let total = 0;
    for (const messages of this.history.values()) {
      total += messages.length;
    }
    return total;
  }

  /**
   * Get active guild count
   */
  getActiveGuildCount(): number {
    return this.history.size;
  }

  /**
   * Prune old messages (optional maintenance)
   */
  pruneOld(maxAgeMs: number = 3600000): number {
    const cutoffTime = Date.now() - maxAgeMs;
    let prunedCount = 0;

    for (const [guildId, messages] of this.history.entries()) {
      const beforeCount = messages.length;
      const filtered = messages.filter(msg => msg.timestamp >= cutoffTime);
      
      if (filtered.length === 0) {
        this.history.delete(guildId);
      } else {
        this.history.set(guildId, filtered);
      }

      prunedCount += beforeCount - filtered.length;
    }

    if (prunedCount > 0) {
      log.info('Pruned old messages', { prunedCount, maxAgeMs });
    }

    return prunedCount;
  }

  /**
   * Export history for a guild (useful for fact extraction)
   */
  exportHistory(guildId: string): Message[] {
    return this.getRecent(guildId);
  }

  /**
   * Import messages (useful for testing or restoration)
   */
  importMessages(guildId: string, messages: Message[]): void {
    this.history.set(guildId, messages.slice(-this.maxMessages));
    log.info(`Imported messages for guild ${guildId}`, { count: messages.length });
  }
}

/**
 * Export singleton instance
 */
export const conversationHistory = new ConversationHistory();
