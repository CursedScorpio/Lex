/**
 * Cartesia TTS Service
 * Uses Sonic model for ultra-low latency text-to-speech
 */

import { Cartesia } from '@cartesia/cartesia-js';
import { Readable, PassThrough } from 'stream';
import { config } from '../config';
import { logger } from '../utils/logger';
import { TTSOutput } from '../types';
import prism from 'prism-media';

const log = logger.withContext('Cartesia');

export interface CartesiaConfig {
  apiKey: string;
  model: string;
  voice: string;
  language: string;
  outputFormat: {
    container: string;
    encoding: string;
    sampleRate: number;
  };
}

/**
 * Cartesia TTS Service
 * Converts text to speech with ~35ms latency
 */
export class CartesiaService {
  private client: Cartesia;
  private config: CartesiaConfig;

  constructor() {
    this.config = {
      apiKey: config.apiKeys.cartesia,
      model: 'sonic-english',
      voice: 'a0e99841-438c-4a64-b679-ae501e7d6091', // Default voice ID (can be customized)
      language: 'en',
      outputFormat: {
        container: 'raw',
        encoding: 'pcm_s16le',
        sampleRate: 48000, // Match Discord's sample rate
      },
    };

    this.client = new Cartesia({ apiKey: this.config.apiKey });
    log.info('Cartesia service initialized');
  }

  /**
   * Generate speech from text
   */
  async generateSpeech(
    text: string,
    language: string = 'en'
  ): Promise<TTSOutput> {
    const startTime = Date.now();

    try {
      log.debug('Generating speech', { text, language });

      // Select appropriate model based on language
      const model = this.selectModel(language);

      // Create WebSocket connection for streaming
      const response = await this.client.tts.bytes({
        model_id: model,
        voice: {
          mode: 'id',
          id: this.config.voice,
        },
        transcript: text,
        output_format: {
          container: this.config.outputFormat.container as any,
          encoding: this.config.outputFormat.encoding as any,
          sample_rate: this.config.outputFormat.sampleRate,
        },
        language: this.mapLanguageCode(language),
      });

      // Create readable stream from response
      const audioStream = new PassThrough();
      
      // Convert async iterator to stream
      (async () => {
        try {
          for await (const chunk of response) {
            audioStream.write(Buffer.from(chunk));
          }
          audioStream.end();
        } catch (error) {
          log.error('Error streaming TTS audio', error);
          audioStream.destroy(error as Error);
        }
      })();

      const latencyMs = Date.now() - startTime;

      log.info('Speech generated', {
        latencyMs,
        textLength: text.length,
      });

      return {
        audioStream,
        format: 'pcm_s16le',
        latencyMs,
        durationMs: this.estimateDuration(text),
      };
    } catch (error) {
      log.error('Failed to generate speech', error);
      throw error;
    }
  }

  /**
   * Generate speech as Opus stream (Discord-compatible)
   */
  async generateSpeechOpus(
    text: string,
    language: string = 'en'
  ): Promise<Readable> {
    try {
      const ttsOutput = await this.generateSpeech(text, language);
      
      // Convert PCM to Opus for Discord
      const encoder = new prism.opus.Encoder({
        rate: 48000,
        channels: 1,
        frameSize: 960,
      });

      encoder.on('error', (error) => {
        log.error('Opus encoder error', error);
      });

      ttsOutput.audioStream.pipe(encoder);
      
      return encoder;
    } catch (error) {
      log.error('Failed to generate Opus speech', error);
      throw error;
    }
  }

  /**
   * Stream speech generation for lower latency
   */
  async* streamSpeech(
    text: string,
    language: string = 'en'
  ): AsyncGenerator<Buffer, void, unknown> {
    try {
      const model = this.selectModel(language);

      const response = await this.client.tts.bytes({
        model_id: model,
        voice: {
          mode: 'id',
          id: this.config.voice,
        },
        transcript: text,
        output_format: {
          container: this.config.outputFormat.container as any,
          encoding: this.config.outputFormat.encoding as any,
          sample_rate: this.config.outputFormat.sampleRate,
        },
        language: this.mapLanguageCode(language),
      });

      for await (const chunk of response) {
        yield Buffer.from(chunk);
      }

      log.debug('Streaming speech completed');
    } catch (error) {
      log.error('Failed to stream speech', error);
      throw error;
    }
  }

  /**
   * Select appropriate model based on language
   */
  private selectModel(language: string): string {
    // Moroccan/Arabic uses multilingual model
    if (language === 'moroccan' || language === 'arabic' || language === 'ar') {
      return 'sonic-multilingual';
    }
    // Cartesia supports sonic-english and sonic-multilingual
    if (language === 'en' || language === 'english') {
      return 'sonic-english';
    }
    return 'sonic-multilingual';
  }

  /**
   * Map language codes to Cartesia format
   */
  private mapLanguageCode(language: string): string {
    // Map Moroccan to Arabic
    if (language === 'moroccan') {
      return 'ar';
    }
    
    const languageMap: Record<string, string> = {
      en: 'en',
      es: 'es',
      fr: 'fr',
      de: 'de',
      it: 'it',
      pt: 'pt',
      pl: 'pl',
      tr: 'tr',
      ru: 'ru',
      nl: 'nl',
      cs: 'cs',
      ar: 'ar',
      zh: 'zh',
      ja: 'ja',
      ko: 'ko',
      hi: 'hi',
    };

    return languageMap[language.toLowerCase().slice(0, 2)] || 'en';
  }

  /**
   * Estimate audio duration from text length
   * Rough estimate: ~150 words per minute, ~5 characters per word
   */
  private estimateDuration(text: string): number {
    const characters = text.length;
    const words = characters / 5;
    const minutes = words / 150;
    return Math.ceil(minutes * 60 * 1000); // Convert to milliseconds
  }

  /**
   * Set voice ID
   */
  setVoice(voiceId: string): void {
    this.config.voice = voiceId;
    log.info('Voice updated', { voiceId });
  }

  /**
   * Update configuration
   */
  updateConfig(updates: Partial<CartesiaConfig>): void {
    this.config = { ...this.config, ...updates };
    log.info('Cartesia configuration updated', updates);
  }

  /**
   * Get current configuration
   */
  getConfig(): CartesiaConfig {
    return { ...this.config };
  }

  /**
   * List available voices (placeholder - implement if Cartesia provides API)
   */
  async listVoices(): Promise<string[]> {
    // This would require Cartesia API support
    log.warn('Voice listing not implemented');
    return [this.config.voice];
  }
}

/**
 * Export singleton instance
 */
export const cartesiaService = new CartesiaService();
