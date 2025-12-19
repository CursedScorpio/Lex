/**
 * Automatic fact extraction background job
 * Periodically analyzes conversations and extracts user facts
 */

import { EventEmitter } from 'events';
import { conversationHistory } from './shortTerm';
import { vectorMemory } from './vectorStore';
import { groqService } from '../services/groq';
import { config } from '../config';
import { logger } from '../utils/logger';
import { MemoryFact, FactExtractionResult } from '../types';

const log = logger.withContext('FactExtractor');

/**
 * Background Fact Extractor
 * Auto-learns about users from conversations
 */
export class FactExtractor extends EventEmitter {
  private intervalId: NodeJS.Timeout | null = null;
  private isRunning: boolean = false;
  private extractionInterval: number;
  private lastExtractionTime: Map<string, number> = new Map();

  constructor(intervalMs: number = config.memory.factExtractionIntervalMs) {
    super();
    this.extractionInterval = intervalMs;
    log.info('Fact extractor initialized', { intervalMs });
  }

  /**
   * Start the background extraction job
   */
  start(): void {
    if (this.isRunning) {
      log.warn('Fact extractor already running');
      return;
    }

    this.isRunning = true;
    this.intervalId = setInterval(() => {
      this.extractAllGuilds().catch((error) => {
        log.error('Error in extraction cycle', error);
      });
    }, this.extractionInterval);

    log.info('Fact extractor started');
    this.emit('started');
  }

  /**
   * Stop the background extraction job
   */
  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
    log.info('Fact extractor stopped');
    this.emit('stopped');
  }

  /**
   * Extract facts from all active guilds
   */
  private async extractAllGuilds(): Promise<void> {
    const activeGuilds = conversationHistory.getActiveGuildCount();
    
    if (activeGuilds === 0) {
      log.debug('No active guilds for extraction');
      return;
    }

    log.debug(`Starting extraction cycle for ${activeGuilds} guilds`);

    // Get all guild histories
    const totalMessages = conversationHistory.getTotalMessageCount();
    
    if (totalMessages < 5) {
      log.debug('Not enough messages for extraction', { totalMessages });
      return;
    }

    // Extract from each guild with recent activity
    // This is a simplified approach - in production, you'd iterate through actual guild IDs
    await this.extractFromRecentMessages();
  }

  /**
   * Extract facts from recent conversation messages
   */
  private async extractFromRecentMessages(): Promise<void> {
    try {
      // For simplicity, we'll need to track guild IDs separately
      // This is a placeholder implementation
      log.debug('Extracting facts from recent messages');

      // In a real implementation, you'd track guild IDs and extract per guild
      // For now, this serves as the structure
      
      this.emit('extractionComplete', { factsExtracted: 0 });
    } catch (error) {
      log.error('Failed to extract from recent messages', error);
      this.emit('error', error);
    }
  }

  /**
   * Extract facts for a specific guild
   */
  async extractForGuild(guildId: string): Promise<FactExtractionResult[]> {
    try {
      const lastExtraction = this.lastExtractionTime.get(guildId) || 0;
      const timeSinceLastExtraction = Date.now() - lastExtraction;

      // Don't extract too frequently
      if (timeSinceLastExtraction < this.extractionInterval / 2) {
        log.debug('Skipping extraction (too recent)', { guildId, timeSinceLastExtraction });
        return [];
      }

      // Get recent messages
      const messages = conversationHistory.getRecent(guildId);

      if (messages.length < 5) {
        log.debug('Not enough messages for extraction', { guildId, count: messages.length });
        return [];
      }

      log.info('Extracting facts', { guildId, messageCount: messages.length });

      // Extract facts using LLM
      const extractedFacts = await groqService.extractFacts(messages);

      // Store facts in vector database
      const results: FactExtractionResult[] = [];

      for (const extracted of extractedFacts) {
        const user = messages.find(m => m.userId === extracted.userId);
        if (!user) continue;

        const fact: MemoryFact = {
          userId: extracted.userId,
          username: user.username,
          fact: extracted.fact,
          confidence: extracted.confidence,
          timestamp: Date.now(),
          source: guildId,
        };

        await vectorMemory.storeFact(fact);

        results.push({
          userId: extracted.userId,
          facts: [{ fact: extracted.fact, confidence: extracted.confidence }],
          sourceMessages: messages.map(m => m.text),
          extractedAt: Date.now(),
        });

        log.info('Fact stored', {
          userId: extracted.userId,
          username: user.username,
          confidence: extracted.confidence,
        });
      }

      // Update last extraction time
      this.lastExtractionTime.set(guildId, Date.now());

      this.emit('factsExtracted', { guildId, count: results.length });

      return results;
    } catch (error) {
      log.error('Failed to extract facts for guild', error);
      this.emit('error', { guildId, error });
      return [];
    }
  }

  /**
   * Manually trigger extraction for a guild
   */
  async triggerExtraction(guildId: string): Promise<number> {
    try {
      const results = await this.extractForGuild(guildId);
      log.info('Manual extraction triggered', { guildId, factsExtracted: results.length });
      return results.length;
    } catch (error) {
      log.error('Manual extraction failed', error);
      throw error;
    }
  }

  /**
   * Get extraction statistics
   */
  getStats(): {
    isRunning: boolean;
    extractionInterval: number;
    lastExtractionTimes: Record<string, number>;
  } {
    return {
      isRunning: this.isRunning,
      extractionInterval: this.extractionInterval,
      lastExtractionTimes: Object.fromEntries(this.lastExtractionTime),
    };
  }

  /**
   * Update extraction interval
   */
  setInterval(intervalMs: number): void {
    this.extractionInterval = intervalMs;
    
    if (this.isRunning) {
      this.stop();
      this.start();
    }

    log.info('Extraction interval updated', { intervalMs });
  }

  /**
   * Clear extraction history
   */
  clearHistory(): void {
    this.lastExtractionTime.clear();
    log.info('Extraction history cleared');
  }
}

/**
 * Export singleton instance
 */
export const factExtractor = new FactExtractor();
