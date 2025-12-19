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
      model: config.tts.modelId,
      voice: config.tts.voiceId,
      language: config.tts.language,
      outputFormat: {
        container: 'raw',
        encoding: 'pcm_s16le',
        sampleRate: config.tts.sampleRate,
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
    text: string
  ): Promise<TTSOutput> {
    const startTime = Date.now();

    try {
      log.debug('Generating speech', { text, model: this.config.model });

      // Create WebSocket connection for streaming
      const response = await this.client.tts.bytes({
        model_id: this.config.model,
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
        language: this.config.language,
      });

      // BUFFERED MODE - Collect all audio first for reliable playback
      let audioBuffer: Buffer;
      
      if (response instanceof ArrayBuffer) {
        // Simple ArrayBuffer - convert directly
        audioBuffer = Buffer.from(response);
        
        // ERROR TRAP: Detect JSON error responses
        if (audioBuffer.length < 1000) {
          log.error('[Cartesia] ERROR RESPONSE (too small, likely JSON error):', {
            size: audioBuffer.length,
            content: audioBuffer.toString(),
          });
          throw new Error(`Cartesia returned invalid audio (${audioBuffer.length} bytes)`);
        }
      } else if (typeof response === 'object' && Symbol.asyncIterator in response) {
        // Async iterable - collect ALL chunks first
        const chunks: Buffer[] = [];
        for await (const chunk of response as AsyncIterable<any>) {
          chunks.push(Buffer.from(chunk));
        }
        audioBuffer = Buffer.concat(chunks);
        log.debug('Audio buffered', { chunks: chunks.length, totalBytes: audioBuffer.length });
        
        // ERROR TRAP: Detect JSON error responses
        if (audioBuffer.length < 1000) {
          log.error('[Cartesia] ERROR RESPONSE (too small, likely JSON error):', {
            size: audioBuffer.length,
            content: audioBuffer.toString(),
          });
          throw new Error(`Cartesia returned invalid audio (${audioBuffer.length} bytes)`);
        }
      } else {
        // Fallback for unknown type
        audioBuffer = Buffer.from(response as any);
      }

      // Create streams from complete buffer
      const monoStream = new PassThrough();
      const audioStream = monoStream.pipe(monoToStereo());
      
      // Write complete buffer and close
      monoStream.write(audioBuffer);
      monoStream.end();

      const latencyMs = Date.now() - startTime;

      log.info('Speech generated (buffered)', {
        latencyMs,
        textLength: text.length,
        format: 'pcm_s16le stereo 24kHz',
        bufferSize: audioBuffer.length,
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
    text: string
  ): Promise<Readable> {
    try {
      const ttsOutput = await this.generateSpeech(text);
      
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
    // Sonic-3 (2025-10-27) supports 42 languages including Arabic
    // Use this for Moroccan/Arabic content
    if (language === 'moroccan' || language === 'arabic' || language === 'ar') {
      return 'sonic-3-2025-10-27';
    }
    // English can use sonic-english or sonic-3
    if (language === 'en' || language === 'english') {
      return 'sonic-english';
    }
    // Default to Sonic-3 for multilingual support
    return 'sonic-3-2025-10-27';
  }

  /**
   * Map language codes to Cartesia format
   */
  private mapLanguageCode(language: string): string {
    // Map Moroccan to Arabic (ar is supported by Sonic-3)
    if (language === 'moroccan') {
      return 'ar';
    }
    // For Arabic/Moroccan, use 'ar' language code
    if (language === 'arabic') {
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
