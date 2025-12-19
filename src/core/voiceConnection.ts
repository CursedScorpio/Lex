/**
 * Discord Voice Connection Manager
 * Handles joining channels, capturing audio, and playing responses
 */

import {
  joinVoiceChannel,
  VoiceConnection,
  VoiceConnectionStatus,
  AudioPlayer,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  entersState,
  StreamType,
} from '@discordjs/voice';
import { VoiceChannel } from 'discord.js';
import { EventEmitter } from 'events';
import { Readable } from 'stream';
import prism from 'prism-media';
import { VoiceState as VoiceStateType } from '../types';
import { streamManager } from './streamManager';
import { logger } from '../utils/logger';

const log = logger.withContext('VoiceManager');

/**
 * Voice Manager
 * Manages Discord voice connections and audio playback
 */
export class VoiceManager extends EventEmitter {
  private connections: Map<string, VoiceStateType> = new Map();
  private audioPlayer: AudioPlayer;
  private client: any = null; // Discord client for username resolution

  constructor() {
    super();
    this.audioPlayer = createAudioPlayer();
    this.setupAudioPlayer();
    log.info('Voice manager initialized');
  }

  /**
   * Set Discord client for username resolution (FIX #1)
   */
  setClient(client: any): void {
    this.client = client;
    log.debug('Discord client set for username resolution');
  }

  /**
   * Setup audio player event handlers
   */
  private setupAudioPlayer(): void {
    this.audioPlayer.on(AudioPlayerStatus.Playing, () => {
      log.info('Audio playback started - user should hear audio now');
    });

    this.audioPlayer.on(AudioPlayerStatus.Idle, () => {
      log.info('Audio playback finished');
    });

    this.audioPlayer.on(AudioPlayerStatus.Paused, () => {
      log.warn('Audio playback paused unexpectedly');
    });

    this.audioPlayer.on(AudioPlayerStatus.Buffering, () => {
      log.info('Audio buffering...');
    });

    this.audioPlayer.on(AudioPlayerStatus.AutoPaused, () => {
      log.warn('Audio auto-paused');
    });

    this.audioPlayer.on('error', (error) => {
      log.error('Audio player error', error);
    });

    this.audioPlayer.on('stateChange', (oldState, newState) => {
      log.info('Audio player state changed', {
        from: oldState.status,
        to: newState.status,
      });
    });
  }

  /**
   * Join a voice channel
   */
  async joinChannel(channel: VoiceChannel): Promise<VoiceConnection> {
    const guildId = channel.guild.id;
    const channelId = channel.id;

    try {
      // Leave existing connection if any
      if (this.connections.has(guildId)) {
        await this.leaveChannel(guildId);
      }

      log.info(`Joining voice channel: ${channel.name}`, { guildId, channelId });

      const connection = joinVoiceChannel({
        channelId,
        guildId,
        adapterCreator: channel.guild.voiceAdapterCreator as any,
        selfDeaf: false,
        selfMute: false,
      });

      log.info('Voice connection created', { 
        guildId, 
        initialState: connection.state.status 
      });

      // Setup handlers BEFORE waiting for ready state
      this.setupConnectionHandlers(connection, guildId);

      // Wait for connection to be ready with better error handling
      try {
        log.info('Waiting for connection to be ready...', { guildId });
        await entersState(connection, VoiceConnectionStatus.Ready, 30000);
        log.info('Connection reached Ready state', { guildId });
      } catch (error) {
        log.error('Failed to reach Ready state', { 
          guildId,
          currentState: connection.state.status,
          error 
        });
        
        // Try to get more details about the connection state
        if (connection.state.status === VoiceConnectionStatus.Signalling) {
          log.error('Stuck in Signalling state - possible network/firewall issue');
        } else if (connection.state.status === VoiceConnectionStatus.Connecting) {
          log.error('Stuck in Connecting state - possible UDP issue');
        }
        
        connection.destroy();
        throw error;
      }

      // Subscribe audio player
      connection.subscribe(this.audioPlayer);

      // Store connection state
      const voiceState: VoiceStateType = {
        guildId,
        channelId,
        connection,
        isActive: true,
        joinedAt: Date.now(),
        activeUsers: new Set(),
      };

      this.connections.set(guildId, voiceState);

      // Setup audio receiver
      this.setupAudioReceiver(connection, guildId);

      log.info(`Successfully joined voice channel: ${channel.name}`, { guildId });
      this.emit('joined', { guildId, channelId });

      return connection;
    } catch (error) {
      log.error('Failed to join voice channel', { 
        guildId, 
        channelId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined
      });
      throw error;
    }
  }

  /**
   * Setup connection event handlers
   */
  private setupConnectionHandlers(connection: VoiceConnection, guildId: string): void {
    log.info('Setting up connection handlers', { guildId });
    
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        log.warn('Voice connection disconnected, attempting to reconnect', { guildId });
        await entersState(connection, VoiceConnectionStatus.Ready, 5000);
        log.info('Reconnected successfully', { guildId });
      } catch (error) {
        log.error('Failed to reconnect', error);
        connection.destroy();
        this.connections.delete(guildId);
        this.emit('disconnected', { guildId });
      }
    });

    connection.on(VoiceConnectionStatus.Destroyed, () => {
      log.info('Voice connection destroyed', { guildId });
      this.connections.delete(guildId);
      this.emit('destroyed', { guildId });
    });
    
    connection.on(VoiceConnectionStatus.Ready, () => {
      log.info('Voice connection ready', { guildId });
    });
    
    connection.on(VoiceConnectionStatus.Connecting, () => {
      log.debug('Voice connection connecting', { guildId });
    });
    
    connection.on(VoiceConnectionStatus.Signalling, () => {
      log.debug('Voice connection signalling', { guildId });
    });

    connection.on('error', (error) => {
      log.error('Voice connection error', { guildId, error });
      this.emit('error', { guildId, error });
    });
    
    connection.on('stateChange', (oldState, newState) => {
      log.debug('Connection state changed', { 
        guildId, 
        from: oldState.status, 
        to: newState.status 
      });
    });
  }

  /**
   * Setup audio receiver for capturing user audio
   */
  private setupAudioReceiver(connection: VoiceConnection, guildId: string): void {
    const receiver = connection.receiver;
    
    log.info('Setting up audio receiver', { guildId });

    receiver.speaking.on('start', async (userId) => {
      log.info('User started speaking', { userId, guildId });
      
      const voiceState = this.connections.get(guildId);
      if (!voiceState) {
        log.warn('No voice state found for guild', { guildId });
        return;
      }

      // Add user to active users
      voiceState.activeUsers.add(userId);

      // Check if pipeline exists
      if (!streamManager.hasPipeline(userId)) {
        try {
          // FIX #1: Get real Discord username/displayName
          let username = `User_${userId.slice(0, 6)}`; // Fallback
          try {
            const guild = this.client?.guilds.cache.get(guildId);
            const member = guild ? await guild.members.fetch(userId) : null;
            username = member?.displayName || member?.user.username || username;
            log.debug('Resolved username', { userId, username });
          } catch (nameError) {
            log.warn('Failed to resolve username, using fallback', { userId });
          }

          // Subscribe to user's audio stream
          log.debug('Subscribing to user audio stream', { userId });
          const audioStream = receiver.subscribe(userId, {
            end: {
              behavior: 0, // Manual - don't auto-end
            },
          });

          // Create audio pipeline
          log.debug('Creating audio pipeline', { userId, username });
          await streamManager.createUserPipeline(userId, username, audioStream);

          log.info('Audio pipeline created successfully', { userId, username });
          this.emit('userSpeaking', { guildId, userId, username });
        } catch (error) {
          log.error(`Failed to setup pipeline for user ${userId}`, error);
        }
      }
    });

    receiver.speaking.on('end', (userId) => {
      log.debug(`User stopped speaking`, { userId, guildId });
    });
  }

  /**
   * Leave voice channel
   */
  async leaveChannel(guildId: string): Promise<void> {
    const voiceState = this.connections.get(guildId);
    
    if (!voiceState) {
      log.warn('No active connection to leave', { guildId });
      return;
    }

    try {
      log.info('Leaving voice channel', { guildId });

      // Close all user pipelines
      await streamManager.closeAll();

      // Destroy connection
      voiceState.connection.destroy();
      this.connections.delete(guildId);

      log.info('Left voice channel', { guildId });
      this.emit('left', { guildId });
    } catch (error) {
      log.error('Error leaving voice channel', error);
      throw error;
    }
  }

  /**
   * Play audio in voice channel
   */
  async playAudio(guildId: string, audioStream: Readable): Promise<void> {
    const voiceState = this.connections.get(guildId);
    
    if (!voiceState) {
      throw new Error('Not connected to voice channel');
    }

    try {
      // OPUS FIX: Direct 24kHz PCM -> Opus encoding (no FFmpeg needed)
      // Cartesia outputs 24kHz stereo PCM
      // Opus encoder handles the encoding + pacing naturally
      // This fixes the timing issue without complex FFmpeg piping
      
      // Collect buffer from stream
      const chunks: Buffer[] = [];
      for await (const chunk of audioStream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const audioBuffer = Buffer.concat(chunks);

      log.debug('Collected audio buffer', {
        size: audioBuffer.length,
        estimatedDuration: Math.round((audioBuffer.length / (24000 * 2 * 2)) * 1000),
      });

      // Create Opus encoder directly (24kHz - Sonic-3 native rate)
      const opusEncoder = new prism.opus.Encoder({
        rate: 24000,          // Match Cartesia Sonic-3 native rate
        channels: 2,
        frameSize: 480,       // 20ms frames at 24kHz
      });

      // Add error handler
      opusEncoder.on('error', (err) => {
        log.error('Opus encoder error', { error: err.message, guildId });
      });

      const pcmStream = Readable.from(audioBuffer);
      const encodedStream = pcmStream.pipe(opusEncoder);

      // Add error handler for encoded stream
      encodedStream.on('error', (err) => {
        log.error('Encoded stream error', { error: err.message, guildId });
      });

      const resource = createAudioResource(encodedStream, {
        inputType: StreamType.Opus, // Opus-encoded (paced by encoder)
        metadata: {
          title: 'Bot Response',
        },
        inlineVolume: true,
      });

      // Set volume to max
      if (resource.volume) {
        resource.volume.setVolume(1.0);
      }

      log.info('Created audio resource', {
        guildId,
        inputType: 'Opus',
        hasVolume: resource.volume !== undefined,
        volume: resource.volume?.volume,
        bufferSize: audioBuffer.length,
        encoding: '24kHz stereo Opus',
      });

      this.audioPlayer.play(resource);

      log.info('Playing audio - submitted to player', { 
        guildId,
        playerState: this.audioPlayer.state.status,
        connectionState: voiceState.connection.state.status,
      });
      
      this.emit('audioPlaying', { guildId });
    } catch (error) {
      log.error('Failed to play audio', error);
      throw error;
    }
  }

  /**
   * Get connection for guild
   */
  getConnection(guildId: string): VoiceConnection | undefined {
    return this.connections.get(guildId)?.connection;
  }

  /**
   * Check if connected to guild
   */
  isConnected(guildId: string): boolean {
    return this.connections.has(guildId);
  }

  /**
   * Get all active guild IDs
   */
  getActiveGuildIds(): string[] {
    return Array.from(this.connections.keys());
  }

  /**
   * Leave all voice channels
   */
  async leaveAll(): Promise<void> {
    const guildIds = this.getActiveGuildIds();
    log.info(`Leaving ${guildIds.length} voice channels`);

    await Promise.all(guildIds.map(guildId => this.leaveChannel(guildId)));
  }

  /**
   * Get statistics
   */
  getStats(): {
    activeConnections: number;
    totalUsers: number;
    guilds: Array<{ guildId: string; channelId: string; users: number }>;
  } {
    const guilds = Array.from(this.connections.values()).map(state => ({
      guildId: state.guildId,
      channelId: state.channelId,
      users: state.activeUsers.size,
    }));

    const totalUsers = guilds.reduce((sum, g) => sum + g.users, 0);

    return {
      activeConnections: this.connections.size,
      totalUsers,
      guilds,
    };
  }
}

/**
 * Export singleton instance
 */
export const voiceManager = new VoiceManager();
