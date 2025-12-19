# Configuration Guide

This Discord voice bot is fully configurable via environment variables. Copy `.env.example` to `.env` and customize the settings below.

## Quick Start

```bash
cp .env.example .env
# Edit .env with your API keys and preferences
npm install
npm run dev
```

## Configuration Options

### Discord Settings
```env
DISCORD_TOKEN=your_discord_bot_token
DISCORD_CLIENT_ID=your_discord_client_id
```

### Bot Settings
```env
BOT_NAME=Lex                    # Bot's display name
BOT_PREFIX=!                     # Command prefix
BOT_LANGUAGE=english             # Bot's response language
```

### Text-to-Speech (Cartesia)
```env
CARTESIA_API_KEY=your_api_key
CARTESIA_MODEL_ID=sonic-english  # Model: sonic-english, sonic-3-2025-10-27
CARTESIA_VOICE_ID=...            # Voice ID from Cartesia
CARTESIA_SAMPLE_RATE=24000       # Sample rate: 8000, 16000, 24000, 44100, 48000
CARTESIA_LANGUAGE=en             # Language code: en, es, fr, ar, etc.
```

### Speech-to-Text (Groq Whisper)
```env
GROQ_API_KEY=your_api_key
WHISPER_MODEL=whisper-large-v3   # Whisper model
WHISPER_LANGUAGE=en              # Transcription language
```

### LLM (Groq)
```env
LLM_MODEL=llama-3.3-70b-versatile
LLM_SYSTEM_PROMPT=You are a helpful and friendly voice assistant. Be concise and conversational.
```

### Audio Processing (VAD)
```env
VAD_SILENCE_THRESHOLD_MS=2500   # Silence duration before processing (ms)
VAD_MIN_AUDIO_LENGTH_MS=800     # Minimum audio length to transcribe (ms)
```

### Memory & Context
```env
MEMORY_TOP_K=3                   # Number of relevant memories to retrieve
MEMORY_MIN_SCORE=0.7             # Minimum similarity score for memories
FACT_EXTRACTION_INTERVAL_MS=300000  # How often to extract facts (5 min)
MAX_CONVERSATION_HISTORY=20      # Messages to keep in context
```

### Database Paths
```env
VECTOR_DB_PATH=./data/vectors    # LanceDB vector store
SQLITE_DB_PATH=./data/logs.db    # SQLite logs database
```

### Logging
```env
LOG_LEVEL=info                   # Log level: debug, info, warn, error
```

## Supported Languages

Currently tested and working:
- **English** (`en`) - Full support with `sonic-english` model

## Voice IDs

Get available voice IDs from [Cartesia Voice Library](https://play.cartesia.ai/). Different voices may have different characteristics (gender, age, accent, etc.).

## Sample Rates

- **24000 Hz** - Recommended for most use cases (lower latency, good quality)
- **48000 Hz** - Discord native (may have compatibility issues with some models)
- **44100 Hz** - CD quality (requires upsampling for Discord)

## System Prompt Customization

The `LLM_SYSTEM_PROMPT` supports a `{{botName}}` placeholder that will be replaced with your `BOT_NAME`:

```env
LLM_SYSTEM_PROMPT=You are {{botName}}, a friendly assistant. Be brief and helpful.
```

## Example Configurations

### Basic English Bot
```env
BOT_NAME=Echo
BOT_LANGUAGE=english
CARTESIA_MODEL_ID=sonic-english
CARTESIA_LANGUAGE=en
WHISPER_LANGUAGE=en
LLM_SYSTEM_PROMPT=You are {{botName}}, a helpful voice assistant. Keep responses under 2 sentences.
```

### Performance Optimized
```env
VAD_SILENCE_THRESHOLD_MS=1500   # Faster response
CARTESIA_SAMPLE_RATE=24000       # Lower latency
MAX_CONVERSATION_HISTORY=10      # Less context, faster
```

## Troubleshooting

### Bot not responding to voice
- Check `VAD_SILENCE_THRESHOLD_MS` - increase if cutting off speech
- Check `VAD_MIN_AUDIO_LENGTH_MS` - decrease if ignoring short words

### Audio quality issues
- Try different `CARTESIA_SAMPLE_RATE` values (24000 recommended)
- Verify voice ID is compatible with your model

### Response latency
- Use `sonic-english` for English (faster than multilingual models)
- Reduce `MAX_CONVERSATION_HISTORY`
- Lower `CARTESIA_SAMPLE_RATE`

## Development

```bash
npm run dev    # Development with auto-reload
npm run build  # Production build
npm start      # Production start
```
