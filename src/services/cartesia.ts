/**
 * Cartesia TTS Service
 * Uses Sonic model for ultra-low latency text-to-speech
 */

import { Cartesia } from '@cartesia/cartesia-js';
import { Readable, PassThrough, Transform } from 'stream';
import { config } from '../config';
import { logger } from '../utils/logger';
import { TTSOutput } from '../types';
import prism from 'prism-media';

const log = logger.withContext('Cartesia');

/**
 * Convert mono PCM to stereo by duplicating samples
 * Discord expects stereo 48kHz s16le for Raw audio
 */
function monoToStereo(): Transform {
  return new Transform({
    transform(chunk: Buffer, encoding, callback) {
      // Ensure chunk length is even (complete 16-bit samples)
      const validLength = chunk.length - (chunk.length % 2);
      const stereoBuffer = Buffer.alloc(validLength * 2);
      
      for (let i = 0; i < validLength; i += 2) {
        const sample = chunk.readInt16LE(i);
        stereoBuffer.writeInt16LE(sample, i * 2); // Left channel
        stereoBuffer.writeInt16LE(sample, i * 2 + 2); // Right channel (duplicate)
      }
      callback(null, stereoBuffer);
    },
  });
}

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
  private isWarmedUp: boolean = false;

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
    
    // FIX #4: Warmup connection immediately to reduce first-request latency
    this.warmup().catch(error => {
      log.warn('Cartesia warmup failed (non-critical)', error);
    });
  }

  /**
   * Warmup Cartesia connection to reduce cold-start latency
   */
  private async warmup(): Promise<void> {
    try {
      log.info('Warming up Cartesia connection...');
      const warmupStart = Date.now();
      
      // Generate a very short silent audio to initialize the connection
      const warmupText = '.'; // Minimal text
      await this.client.tts.bytes({
        model_id: 'sonic-multilingual',
        voice: {
          mode: 'id',
          id: this.config.voice,
        },
        transcript: warmupText,
        output_format: {
          container: this.config.outputFormat.container as any,
          encoding: this.config.outputFormat.encoding as any,
          sample_rate: this.config.outputFormat.sampleRate,
        },
        language: 'en',
      });
      
      const warmupTime = Date.now() - warmupStart;
      this.isWarmedUp = true;
      log.info('Cartesia connection warmed up', { warmupTimeMs: warmupTime });
    } catch (error) {
      log.error('Failed to warm up Cartesia connection', error);
      // Don't throw - allow bot to continue
    }
  }

  /**
   * Generate speech from text (STREAMING MODE for instant playback)
   */
  async generateSpeech(
    text: string,
    language: string = 'en'
  ): Promise<TTSOutput> {
    const startTime = Date.now();

    try {
      log.debug('Generating speech (streaming mode)', { text, language });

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

      // FIX #4: STREAMING MODE - Return stream immediately, pipe chunks as they arrive
      const monoStream = new PassThrough();
      const audioStream = monoStream.pipe(monoToStereo());
      
      // Start background streaming process (non-blocking)
      (async () => {
        try {
          // Handle response - in v1.3+ bytes() returns ArrayBuffer directly
          if (response instanceof ArrayBuffer) {
            monoStream.write(Buffer.from(response));
            monoStream.end();
          } else if (typeof response === 'object' && Symbol.asyncIterator in response) {
            // STREAMING: Write chunks as they arrive (instant playback!)
            let totalBytes = 0;
            for await (const chunk of response as any) {
              const buffer = Buffer.from(chunk);
              monoStream.write(buffer);
              totalBytes += buffer.length;
            }
            monoStream.end();
            log.debug('Streaming complete', { totalBytes });
          } else {
            // Assume it's a buffer or similar
            monoStream.write(Buffer.from(response as any));
            monoStream.end();
          }
        } catch (error) {
          log.error('Error streaming TTS audio', error);
          monoStream.destroy(error as Error);
        }
      })();

      const latencyMs = Date.now() - startTime;

      log.info('Speech stream ready (streaming mode)', {
        latencyMs,
        textLength: text.length,
        format: 'pcm_s16le stereo',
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

      // Handle response - in v1.3+ bytes() returns ArrayBuffer directly
      if (response instanceof ArrayBuffer) {
        yield Buffer.from(response);
      } else if (typeof response === 'object' && Symbol.asyncIterator in response) {
        for await (const chunk of response as any) {
          yield Buffer.from(chunk);
        }
      } else {
        yield Buffer.from(response as any);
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
