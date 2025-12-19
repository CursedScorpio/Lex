/**
 * Groq LLM Service
 * Uses Llama 3.3 70B for fast, cost-efficient responses
 * Also provides Whisper-Large-V3 for accurate Arabic/Darija transcription
 */

import Groq from 'groq-sdk';
import { config } from '../config';
import { logger } from '../utils/logger';
import { LLMResponse, Message, MemoryFact } from '../types';
import * as fs from 'fs';
import * as path from 'path';
import { Buffer } from 'buffer';

const log = logger.withContext('Groq');

export interface GroqConfig {
  apiKey: string;
  model: string;
  maxTokens: number;
  temperature: number;
}

/**
 * Groq LLM Service
 * Handles text generation with context and memory injection
 */
export class GroqService {
  private client: Groq;
  private config: GroqConfig;

  constructor() {
    this.config = {
      apiKey: config.apiKeys.groq,
      model: config.llm.model,
      maxTokens: 150, // Keep responses brief for voice
      temperature: 0.7,
    };

    this.client = new Groq({ apiKey: this.config.apiKey });
    log.info('Groq service initialized', { model: this.config.model });
  }

  /**
   * Generate a response with context and memory
   */
  async generateResponse(
    userMessage: string,
    conversationHistory: Message[],
    memoryFacts: MemoryFact[] = [],
    userLanguage: string = 'en'
  ): Promise<LLMResponse> {
    const startTime = Date.now();

    try {
      // Build system prompt with context
      const systemPrompt = this.buildSystemPrompt(memoryFacts);

      // Build message history
      const messages: Groq.Chat.ChatCompletionMessageParam[] = [
        { role: 'system', content: systemPrompt },
        ...this.formatConversationHistory(conversationHistory),
        { role: 'user', content: userMessage },
      ];

      log.debug('Generating response', {
        historyLength: conversationHistory.length,
        memoryFactsCount: memoryFacts.length,
        language: userLanguage,
      });

      // Call Groq API
      const completion = await this.client.chat.completions.create({
        model: this.config.model,
        messages,
        max_tokens: this.config.maxTokens,
        temperature: this.config.temperature,
        stream: false,
      });

      const responseText = completion.choices[0]?.message?.content || '';
      const tokensUsed = completion.usage?.total_tokens || 0;
      const latencyMs = Date.now() - startTime;

      log.info('Response generated', {
        tokensUsed,
        latencyMs,
        responseLength: responseText.length,
      });

      return {
        text: responseText.trim(),
        language: userLanguage,
        tokensUsed,
        latencyMs,
        model: this.config.model,
      };
    } catch (error) {
      log.error('Failed to generate response', error);
      throw error;
    }
  }

  /**
   * Generate a streaming response
   */
  async* generateStreamingResponse(
    userMessage: string,
    conversationHistory: Message[],
    memoryFacts: MemoryFact[] = []
  ): AsyncGenerator<string, void, unknown> {
    const startTime = Date.now();

    try {
      const systemPrompt = this.buildSystemPrompt(memoryFacts);
      const messages: Groq.Chat.ChatCompletionMessageParam[] = [
        { role: 'system', content: systemPrompt },
        ...this.formatConversationHistory(conversationHistory),
        { role: 'user', content: userMessage },
      ];

      const stream = await this.client.chat.completions.create({
        model: this.config.model,
        messages,
        max_tokens: this.config.maxTokens,
        temperature: this.config.temperature,
        stream: true,
      });

      log.debug('Streaming response started');

      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content;
        if (content) {
          yield content;
        }
      }

      const latencyMs = Date.now() - startTime;
      log.info('Streaming response completed', { latencyMs });
    } catch (error) {
      log.error('Failed to generate streaming response', error);
      throw error;
    }
  }

  /**
   * Generate embeddings for text (for vector storage)
   */
  async generateEmbedding(text: string): Promise<number[]> {
    try {
      // Note: Groq doesn't have a direct embedding endpoint yet
      // For now, we'll use a simple hash-based approach or integrate with another service
      // In production, you'd use a dedicated embedding model like text-embedding-3-small
      
      log.warn('Using fallback embedding generation (consider integrating a dedicated embedding service)');
      
      // Simple fallback: use text features as pseudo-embedding
      // In production, replace this with actual embedding API
      return this.generateFallbackEmbedding(text);
    } catch (error) {
      log.error('Failed to generate embedding', error);
      throw error;
    }
  }

  /**
   * Fallback embedding generation (replace with real embedding service)
   */
  private generateFallbackEmbedding(text: string): number[] {
    // Simple character frequency-based pseudo-embedding
    // This is NOT production-quality, use a real embedding model
    const embedding = new Array(384).fill(0);
    const normalized = text.toLowerCase();
    
    for (let i = 0; i < normalized.length; i++) {
      const charCode = normalized.charCodeAt(i);
      const idx = charCode % 384;
      embedding[idx] += 1 / normalized.length;
    }
    
    return embedding;
  }

  /**
   * Build system prompt with context injection
   */
  private buildSystemPrompt(memoryFacts: MemoryFact[]): string {
    const botName = config.bot.name;
    
    // Use configurable system prompt
    let prompt = config.llm.systemPrompt.replace('{{botName}}', botName);

    // Inject memory context if available
    if (memoryFacts.length > 0) {
      prompt += '\n\n## MEMORY CONTEXT\nThings you remember about users:\n';
      for (const fact of memoryFacts) {
        prompt += `- ${fact.username}: ${fact.fact}\n`;
      }
    }

    return prompt;
  }

  /**
   * Format conversation history for Groq API
   */
  private formatConversationHistory(
    history: Message[]
  ): Groq.Chat.ChatCompletionMessageParam[] {
    return history.map((msg) => ({
      role: 'user' as const,
      content: `[${msg.username} (${msg.language})]: ${msg.text}`,
    }));
  }

  /**
   * Extract facts from conversation (for memory system)
   */
  async extractFacts(messages: Message[]): Promise<Array<{ userId: string; fact: string; confidence: number }>> {
    try {
      const conversationText = messages
        .map((m) => `${m.username}: ${m.text}`)
        .join('\n');

      const systemPrompt = `You are a fact extraction assistant. Extract permanent, useful facts about users from this conversation.

RULES:
- Only extract facts that are explicitly stated
- Ignore opinions, temporary states, or casual remarks
- Return JSON array or null if no facts found
- Format: [{"userId": "id", "fact": "statement", "confidence": 0.0-1.0}]

Example output:
[
  {"userId": "123", "fact": "is a software engineer at Google", "confidence": 0.9},
  {"userId": "456", "fact": "lives in San Francisco", "confidence": 0.85}
]`;

      const completion = await this.client.chat.completions.create({
        model: this.config.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Extract facts from:\n\n${conversationText}` },
        ],
        max_tokens: 500,
        temperature: 0.3, // Lower temperature for factual extraction
      });

      const responseText = completion.choices[0]?.message?.content || 'null';
      
      // Try to parse JSON response
      try {
        const jsonMatch = responseText.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          const facts = JSON.parse(jsonMatch[0]);
          log.info('Facts extracted', { count: facts.length });
          return facts;
        }
      } catch (parseError) {
        log.warn('Failed to parse fact extraction response', { responseText });
      }

      return [];
    } catch (error) {
      log.error('Failed to extract facts', error);
      return [];
    }
  }

  /**
   * Transcribe audio using Whisper-Large-V3
   * Handles Moroccan Darija, Arabizi, and multilingual audio
   */
  async transcribe(
    audioBuffer: Buffer
  ): Promise<{ text: string; language: string }> {
    const startTime = Date.now();

    try {
      log.debug('Transcribing audio with Whisper', {
        bufferSize: audioBuffer.length,
        model: config.whisper.model,
        language: config.whisper.language,
      });

      // Create temporary file for Whisper (it requires a file, not buffer)
      const tempDir = '/tmp';
      const tempFile = path.join(tempDir, `whisper-${Date.now()}.wav`);
      
      fs.writeFileSync(tempFile, audioBuffer);

      try {
        const transcription = await this.client.audio.transcriptions.create({
          file: fs.createReadStream(tempFile),
          model: config.whisper.model as any,
          language: config.whisper.language,
          response_format: 'json',
          temperature: 0.0, // Deterministic for accuracy
        });

        const latencyMs = Date.now() - startTime;

        log.info('Whisper transcription complete', {
          text: transcription.text.substring(0, 100),
          language: config.whisper.language,
          latencyMs,
        });

        return {
          text: transcription.text,
          language: config.whisper.language,
        };
      } finally {
        // Clean up temp file
        try {
          fs.unlinkSync(tempFile);
        } catch (err) {
          log.debug('Failed to delete temp file', { tempFile });
        }
      }
    } catch (error) {
      log.error('Whisper transcription failed', error);
      throw error;
    }
  }

  /**
   * Update configuration
   */
  updateConfig(updates: Partial<GroqConfig>): void {
    this.config = { ...this.config, ...updates };
    log.info('Groq configuration updated', updates);
  }

  /**
   * Get current configuration
   */
  getConfig(): GroqConfig {
    return { ...this.config };
  }
}

/**
 * Export singleton instance
 */
export const groqService = new GroqService();
