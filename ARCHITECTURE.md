# Smart Sentinel Architecture

## Complete Data Flow

```
┌─────────────────────────────────────────────────────────────────────┐
│                         DISCORD VOICE CHANNEL                        │
│                                                                      │
│  👤 User 1 speaks   👤 User 2 speaks   👤 User 3 speaks            │
│       │                   │                   │                     │
└───────┼───────────────────┼───────────────────┼─────────────────────┘
        │                   │                   │
        ▼                   ▼                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│                    PER-USER AUDIO PIPELINES                          │
│  ┌────────────────┐  ┌────────────────┐  ┌────────────────┐        │
│  │ User 1 Stream  │  │ User 2 Stream  │  │ User 3 Stream  │        │
│  └───────┬────────┘  └───────┬────────┘  └───────┬────────┘        │
│          │                   │                   │                  │
│          ▼                   ▼                   ▼                  │
│  ┌────────────────────────────────────────────────────────┐         │
│  │  STAGE 1: Local VAD (Silero v5 ONNX)                  │         │
│  │  • Filters silence and noise                          │         │
│  │  • CPU only, no API cost                              │         │
│  │  • Configurable threshold (default: 0.5)              │         │
│  └────────────────────┬──────────────────────────────────┘         │
│                       │ (Only voice-containing audio)              │
│                       ▼                                            │
│  ┌────────────────────────────────────────────────────────┐        │
│  │  Audio Resampler (prism-media + FFmpeg)               │        │
│  │  • 48kHz stereo Opus → 16kHz mono PCM                │        │
│  │  • C++ bindings for efficiency                        │        │
│  └────────────────────┬──────────────────────────────────┘        │
└────────────────────────┼──────────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────────────────────┐
│  STAGE 2: Deepgram Nova-3 STT                                       │
│  ┌────────────────────────────────────────────────────────┐         │
│  │  WebSocket Connection per User                         │         │
│  │  • Model: nova-3                                       │         │
│  │  • Smart format: auto-punctuation                     │         │
│  │  • Multi-language detection                           │         │
│  │  • Latency: <300ms                                    │         │
│  └────────────────────┬──────────────────────────────────┘         │
│                       │                                            │
│                       ▼                                            │
│  📝 Transcription: {userId, username, text, language, timestamp}   │
└────────────────────────┼──────────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────────────────────┐
│  SHORT-TERM MEMORY                                                  │
│  • Store last 20 messages per guild                                │
│  • Thread-safe in-memory array                                     │
└────────────────────────┼──────────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────────────────────┐
│  STAGE 3: SMART LOGIC GATE                                          │
│  ┌────────────────────────────────────────────────────────┐         │
│  │  "Should I Respond?" Decision Tree                     │         │
│  │                                                        │         │
│  │  Rule 1: Direct Mention                               │         │
│  │    → Text contains bot name → YES (confidence: 1.0)   │         │
│  │                                                        │         │
│  │  Rule 2: User Join Event                              │         │
│  │    → Greeting cooldown expired (10min) → YES (0.9)    │         │
│  │                                                        │         │
│  │  Rule 3: Question + Silence                           │         │
│  │    → Detected question + 3s silence → YES (0.75)      │         │
│  │                                                        │         │
│  │  Rule 4: Short Utterance Filter                       │         │
│  │    → "ok", "cool", "yeah" → NO (ignore)               │         │
│  │                                                        │         │
│  │  Rule 5: Contextual Trigger                           │         │
│  │    → Tech question + silence → YES (0.6)              │         │
│  └────────────────────┬──────────────────────────────────┘         │
└────────────────────────┼──────────────────────────────────────────┘
                         │
                 ┌───────┴─────────┐
                 │ Should Respond? │
                 └───────┬─────────┘
                         │
           ┌─────────────┴──────────────┐
           │ NO                         │ YES
           ▼                            ▼
    ┌────────────┐           ┌─────────────────────────┐
    │ Update     │           │ MEMORY SEARCH           │
    │ Memory     │           │                         │
    │ Do Nothing │           │ LanceDB Vector Search   │
    └────────────┘           │ Query: user_input       │
                             │ Top-K: 3                │
                             │ Min Score: 0.7          │
                             │                         │
                             │ Returns: Relevant Facts │
                             └────────┬────────────────┘
                                      │
                                      ▼
                             ┌─────────────────────────┐
                             │ GROQ LLM (Llama 3.3)    │
                             │                         │
                             │ System Prompt:          │
                             │  • Bot identity         │
                             │  • Memory context       │
                             │  • Conversation history │
                             │  • Language instruction │
                             │                         │
                             │ Latency: ~200ms         │
                             │ Throughput: 300 tok/s   │
                             │ Cost: 25x cheaper GPT-4 │
                             └────────┬────────────────┘
                                      │
                                      ▼
                             ┌─────────────────────────┐
                             │ CARTESIA TTS (Sonic)    │
                             │                         │
                             │ Model: sonic-english or │
                             │        sonic-multilingual│
                             │                         │
                             │ Latency: ~35ms          │
                             │ Cost: 70% < ElevenLabs  │
                             │                         │
                             │ Output: Opus stream     │
                             └────────┬────────────────┘
                                      │
                                      ▼
┌──────────────────────────────────────────────────────────────────────┐
│                    DISCORD VOICE OUTPUT                              │
│                                                                      │
│                      🔊 Bot speaks in voice channel                  │
└──────────────────────────────────────────────────────────────────────┘


                         BACKGROUND PROCESSES
┌──────────────────────────────────────────────────────────────────────┐
│  AUTOMATIC FACT EXTRACTION (Every 5 minutes)                         │
│  ┌────────────────────────────────────────────────────────┐          │
│  │  1. Collect recent conversation messages               │          │
│  │  2. Send to Groq: "Extract permanent facts"           │          │
│  │  3. Parse JSON response                                │          │
│  │  4. Generate embeddings                                │          │
│  │  5. Store in LanceDB vector database                  │          │
│  └────────────────────────────────────────────────────────┘          │
└──────────────────────────────────────────────────────────────────────┘


                         METRICS TRACKING
┌──────────────────────────────────────────────────────────────────────┐
│  Real-time Performance Monitoring                                    │
│  • STT latency: avg per call                                         │
│  • LLM latency: avg per call                                         │
│  • TTS latency: avg per call                                         │
│  • Total pipeline: avg end-to-end                                    │
│  • Cost tracking: Deepgram + Groq + Cartesia                        │
│  • API call counts                                                   │
│  • Token usage                                                       │
│                                                                      │
│  Export via /stats command                                           │
└──────────────────────────────────────────────────────────────────────┘
```

## Technology Stack

| Component | Technology | Purpose |
|-----------|-----------|---------|
| **STT** | Deepgram Nova-3 | Speech-to-Text (<300ms, multi-language) |
| **LLM** | Llama 3.3 70B via Groq | Response generation (25x cheaper than GPT-4) |
| **TTS** | Cartesia Sonic | Text-to-Speech (35ms latency, 70% cheaper) |
| **VAD** | Silero VAD v5 via @ricky0123/vad-node | Voice activity detection (local, free) |
| **Audio** | prism-media + FFmpeg | Audio resampling and conversion |
| **Memory** | LanceDB | Vector database for long-term facts |
| **Discord** | discord.js + @discordjs/voice | Voice channel integration |
| **Runtime** | Node.js 18+ TypeScript | Server-side execution |

## Cost Breakdown (1 hour continuous conversation)

| Service | Usage | Rate | Cost |
|---------|-------|------|------|
| Deepgram Nova-3 | ~3600s audio | $0.0005/s | $0.18 |
| Groq Llama 3.3 | ~50k tokens | $0.18/1M | $0.03 |
| Cartesia Sonic | ~10min speech | $0.30/min | $0.30 |
| **TOTAL** | | | **$0.51/hr** |

Compare: OpenAI Realtime API = **~$10/hr** (20x more expensive!)

## Performance Targets

- **STT**: <300ms (Deepgram Nova-3)
- **LLM**: <200ms first token (Groq/Llama 3.3)
- **TTS**: ~35ms (Cartesia Sonic)
- **Total Pipeline**: <500ms end-to-end

## Key Features

✅ **Multi-Speaker Support** - Separate audio streams per user
✅ **Multi-Language** - Auto-detects and responds in same language
✅ **Smart Memory** - Auto-extracts user facts every 5 minutes
✅ **Cost Efficient** - 3-stage filtering prevents unnecessary API calls
✅ **Sub-500ms Latency** - Full pipeline from speech to response
✅ **Customizable** - Bot name, triggers, thresholds all configurable
✅ **Production Ready** - PM2 deployment, auto-restart, logging

## File Structure

```
/home/Lex/
├── src/
│   ├── core/
│   │   ├── logicGate.ts       # Smart response triggers
│   │   ├── streamManager.ts   # Per-user audio pipelines
│   │   └── voiceConnection.ts # Discord voice integration
│   ├── services/
│   │   ├── deepgram.ts        # STT WebSocket wrapper
│   │   ├── groq.ts            # LLM interface
│   │   └── cartesia.ts        # TTS WebSocket wrapper
│   ├── memory/
│   │   ├── shortTerm.ts       # In-memory conversation history
│   │   ├── vectorStore.ts     # LanceDB vector memory
│   │   └── factExtractor.ts   # Background learning job
│   ├── utils/
│   │   ├── vad.ts             # Voice activity detection
│   │   ├── resampler.ts       # Audio format conversion
│   │   ├── logger.ts          # Structured logging
│   │   └── metrics.ts         # Performance tracking
│   ├── prompts/
│   │   └── system.ts          # Prompt templates
│   ├── types/
│   │   └── index.ts           # TypeScript interfaces
│   ├── config.ts              # Environment config loader
│   └── index.ts               # Main orchestration
├── package.json
├── tsconfig.json
├── .env.example
├── .gitignore
├── README.md
├── QUICKSTART.md
├── ecosystem.config.js        # PM2 configuration
└── deploy.sh                  # Deployment script
```

## Environment Variables

| Variable | Purpose | Default |
|----------|---------|---------|
| `BOT_NAME` | Customizable bot name | Echo |
| `VAD_THRESHOLD` | Voice detection sensitivity | 0.5 |
| `SILENCE_DURATION_MS` | Silence before contextual trigger | 3000 |
| `MEMORY_TOP_K` | Facts retrieved per query | 3 |
| `MEMORY_MIN_SCORE` | Minimum similarity score | 0.7 |
| `FACT_EXTRACTION_INTERVAL_MS` | Auto-learning interval | 300000 (5min) |
| `MAX_CONVERSATION_HISTORY` | Messages stored | 20 |

## Production Deployment

```bash
# Install & build
npm install
npm run build

# Deploy with PM2
./deploy.sh

# Monitor
pm2 logs smart-sentinel-bot
pm2 monit
```

## Next Steps

1. Get API keys (see QUICKSTART.md)
2. Configure `.env`
3. Run `./deploy.sh`
4. Test with `/join` in Discord
5. Say "Hey Echo!" to trigger

🎉 Enjoy your production-ready, cost-efficient, lightning-fast Discord voice bot!
