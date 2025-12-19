/**
 * Vector-based long-term memory using LanceDB
 * Stores user facts with embeddings for semantic search
 */

import * as lancedb from '@lancedb/lancedb';
import { MemoryFact } from '../types';
import { config } from '../config';
import { logger } from '../utils/logger';
import { groqService } from '../services/groq';
import * as path from 'path';

const log = logger.withContext('VectorStore');

interface FactRecord {
  id: string;
  userId: string;
  username: string;
  fact: string;
  embedding: number[];
  timestamp: number;
  source?: string;
}

/**
 * Vector Memory Store
 * Manages long-term facts with semantic search capabilities
 */
export class VectorMemory {
  private db: lancedb.Connection | null = null;
  private table: lancedb.Table | null = null;
  private tableName: string = 'user_facts';
  private isInitialized: boolean = false;

  constructor() {
    this.initialize().catch((error) => {
      log.error('Failed to initialize vector store', error);
    });
  }

  /**
   * Initialize LanceDB connection and table
   */
  private async initialize(): Promise<void> {
    try {
      const dbPath = path.resolve(config.database.vectorDbPath);
      log.info('Initializing vector database', { path: dbPath });

      // Connect to LanceDB
      this.db = await lancedb.connect(dbPath);

      // Check if table exists
      const tableNames = await this.db.tableNames();
      
      if (tableNames.includes(this.tableName)) {
        try {
          this.table = await this.db.openTable(this.tableName);
          
          // SCHEMA VALIDATION: Test if dimension matches by attempting a search
          // If dimension mismatch, drop and recreate the table
          try {
            const testEmbedding = new Array(384).fill(0);
            await this.table.vectorSearch(testEmbedding).limit(1).toArray();
            log.info('Opened existing facts table (schema valid)');
          } catch (dimError: any) {
            if (dimError.message?.includes('dimension') || dimError.message?.includes('vector column')) {
              log.warn('Vector dimension mismatch detected - recreating table', { error: dimError.message });
              await this.db.dropTable(this.tableName);
              log.info('Dropped corrupted table');
              // Will create new table below
              throw new Error('Recreate table');
            } else {
              throw dimError;
            }
          }
        } catch (openError: any) {
          if (openError.message !== 'Recreate table') {
            throw openError;
          }
          // Fall through to create new table
        }
      }
      
      // Create table if it doesn't exist or was dropped
      if (!this.table) {
        // Create table with a sample record (LanceDB requires at least one record or schema)
        const sampleRecord: Record<string, unknown> = {
          id: '_init',
          userId: '_system',
          username: 'system',
          fact: 'initialization',
          embedding: new Array(384).fill(0), // FIXED: Match Groq fallback embedding dimension (384)
          timestamp: Date.now(),
          source: 'init'
        };
        this.table = await this.db.createTable(this.tableName, [sampleRecord]);
        // Delete the sample record
        await this.table.delete('id = "_init"');
        log.info('Created new facts table');
      }

      this.isInitialized = true;
      log.info('Vector store initialized successfully');
    } catch (error) {
      log.error('Vector store initialization failed', error);
      // Don't throw - allow bot to start without vector memory
      this.isInitialized = false;
    }
  }

  /**
   * Ensure store is initialized before operations
   */
  private async ensureInitialized(): Promise<void> {
    if (!this.isInitialized) {
      await this.initialize();
    }
  }

  /**
   * Store a new fact with embedding
   */
  async storeFact(fact: MemoryFact): Promise<void> {
    try {
      await this.ensureInitialized();
      if (!this.table) return;

      // Generate embedding if not provided
      let embedding = fact.embedding;
      if (!embedding) {
        embedding = await groqService.generateEmbedding(fact.fact);
      }

      const record: Record<string, unknown> = {
        id: fact.id || `${fact.userId}_${Date.now()}`,
        userId: fact.userId,
        username: fact.username,
        fact: fact.fact,
        embedding,
        timestamp: fact.timestamp || Date.now(),
        source: fact.source,
      };

      // Add to table
      await this.table.add([record]);

      log.info('Fact stored', {
        userId: fact.userId,
        username: fact.username,
        factLength: fact.fact.length,
      });
    } catch (error) {
      log.error('Failed to store fact', error);
      throw error;
    }
  }

  /**
   * Store multiple facts at once
   */
  async storeFacts(facts: MemoryFact[]): Promise<void> {
    try {
      await this.ensureInitialized();

      const records: FactRecord[] = await Promise.all(
        facts.map(async (fact) => {
          let embedding = fact.embedding;
          if (!embedding) {
            embedding = await groqService.generateEmbedding(fact.fact);
          }

          return {
            id: fact.id || `${fact.userId}_${Date.now()}_${Math.random()}`,
            userId: fact.userId,
            username: fact.username,
            fact: fact.fact,
            embedding,
            timestamp: fact.timestamp || Date.now(),
            source: fact.source,
          };
        })
      );

      await this.table!.add(records);

      log.info('Multiple facts stored', { count: facts.length });
    } catch (error) {
      log.error('Failed to store facts', error);
      throw error;
    }
  }

  /**
   * Search for relevant facts using semantic similarity
   */
  async searchRelevant(
    query: string,
    topK: number = config.memory.topK,
    minScore: number = config.memory.minScore
  ): Promise<MemoryFact[]> {
    try {
      await this.ensureInitialized();
      if (!this.table) return [];

      // Generate query embedding
      const queryEmbedding = await groqService.generateEmbedding(query);

      // Search for similar facts using new API
      const results = await this.table
        .vectorSearch(queryEmbedding)
        .limit(topK)
        .toArray();

      // Filter by minimum score and convert to MemoryFact
      const facts: MemoryFact[] = [];
      
      for (const result of results) {
        const score = result._distance ? 1 - result._distance : 0;
        
        if (score >= minScore) {
          facts.push({
            id: result.id as string,
            userId: result.userId as string,
            username: result.username as string,
            fact: result.fact as string,
            embedding: result.embedding as number[],
            confidence: score,
            timestamp: result.timestamp as number,
            source: result.source as string,
          });
        }
      }

      log.debug('Search completed', {
        query: query.slice(0, 50),
        resultsFound: facts.length,
        minScore,
      });

      return facts;
    } catch (error) {
      log.error('Failed to search facts', error);
      return []; // Return empty array on error to prevent breaking the flow
    }
  }

  /**
   * Get all facts for a specific user
   */
  async getUserFacts(userId: string): Promise<MemoryFact[]> {
    try {
      await this.ensureInitialized();
      if (!this.table) return [];

      const results = await this.table
        .query()
        .where(`userId = '${userId}'`)
        .toArray();

      return results.map((r: any) => ({
        id: r.id,
        userId: r.userId,
        username: r.username,
        fact: r.fact,
        embedding: r.embedding,
        timestamp: r.timestamp,
        source: r.source,
      }));
    } catch (error) {
      log.error('Failed to get user facts', error);
      return [];
    }
  }

  /**
   * Delete facts for a user
   */
  async deleteUserFacts(userId: string): Promise<number> {
    try {
      await this.ensureInitialized();

      const beforeCount = await this.table!.countRows();
      await this.table!.delete(`userId = '${userId}'`);
      const afterCount = await this.table!.countRows();

      const deletedCount = beforeCount - afterCount;
      log.info('User facts deleted', { userId, deletedCount });

      return deletedCount;
    } catch (error) {
      log.error('Failed to delete user facts', error);
      return 0;
    }
  }

  /**
   * Delete a specific fact by ID
   */
  async deleteFact(factId: string): Promise<void> {
    try {
      await this.ensureInitialized();
      await this.table!.delete(`id = '${factId}'`);
      log.info('Fact deleted', { factId });
    } catch (error) {
      log.error('Failed to delete fact', error);
      throw error;
    }
  }

  /**
   * Get total fact count
   */
  async getTotalCount(): Promise<number> {
    try {
      await this.ensureInitialized();
      return await this.table!.countRows();
    } catch (error) {
      log.error('Failed to get total count', error);
      return 0;
    }
  }

  /**
   * Get fact count for a user
   */
  async getUserFactCount(userId: string): Promise<number> {
    try {
      await this.ensureInitialized();
      const facts = await this.getUserFacts(userId);
      return facts.length;
    } catch (error) {
      log.error('Failed to get user fact count', error);
      return 0;
    }
  }

  /**
   * Clear all facts (use with caution)
   */
  async clearAll(): Promise<void> {
    try {
      await this.ensureInitialized();
      
      // Drop and recreate table
      await this.db!.dropTable(this.tableName);
      const initialData: FactRecord[] = [];
      this.table = await this.db!.createTable(this.tableName, initialData);

      log.warn('All facts cleared from vector store');
    } catch (error) {
      log.error('Failed to clear all facts', error);
      throw error;
    }
  }

  /**
   * Export all facts (for backup)
   */
  async exportAll(): Promise<MemoryFact[]> {
    try {
      await this.ensureInitialized();

      const results = await this.table!.search([]).execute();

      return results.map((r: any) => ({
        id: r.id,
        userId: r.userId,
        username: r.username,
        fact: r.fact,
        embedding: r.embedding,
        timestamp: r.timestamp,
        source: r.source,
      }));
    } catch (error) {
      log.error('Failed to export facts', error);
      return [];
    }
  }

  /**
   * Get database statistics
   */
  async getStats(): Promise<{
    totalFacts: number;
    uniqueUsers: number;
    oldestFact: number;
    newestFact: number;
  }> {
    try {
      await this.ensureInitialized();

      const facts = await this.exportAll();
      const timestamps = facts.map(f => f.timestamp);

      return {
        totalFacts: facts.length,
        uniqueUsers: new Set(facts.map(f => f.userId)).size,
        oldestFact: timestamps.length > 0 ? Math.min(...timestamps) : 0,
        newestFact: timestamps.length > 0 ? Math.max(...timestamps) : 0,
      };
    } catch (error) {
      log.error('Failed to get stats', error);
      return {
        totalFacts: 0,
        uniqueUsers: 0,
        oldestFact: 0,
        newestFact: 0,
      };
    }
  }
}

/**
 * Export singleton instance
 */
export const vectorMemory = new VectorMemory();
