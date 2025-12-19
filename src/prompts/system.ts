/**
 * System prompts and response templates
 * Centralized prompt management for consistency
 */

import { config } from '../config';
import { MemoryFact } from '../types';

/**
 * Build the main system prompt for conversation
 */
export function buildSystemPrompt(
  memoryFacts: MemoryFact[] = [],
  userLanguage: string = 'en'
): string {
  const botName = config.bot.name;
  const configuredLanguage = config.bot.language;
  
  // Language-specific instructions
  let languageInstruction = '';
  if (configuredLanguage === 'moroccan') {
    languageInstruction = `\n\n🇲🇦 **CRITICAL - LANGUAGE REQUIREMENT**:
- You MUST speak ONLY in Moroccan Darija (الدارجة المغربية)
- Use natural Moroccan expressions and slang
- Mix Arabic and French words naturally as Moroccans do
- Use Latin script (Darija in French/English letters) or Arabic script as appropriate
- Examples: "labas?", "mzyan", "wach kayn", "kifash?", "hna mzyan", "wakha"
- DO NOT use formal Standard Arabic or English unless specifically asked
- Keep responses natural and conversational like a real Moroccan would speak

⚠️ **IMPORTANT - PHONETIC TRANSCRIPTION**:
- User's speech is transcribed phonetically in English letters
- Arabic/Darija words may appear as English-like spellings (e.g., "salam" for "سلام", "labas" for "لاباس")
- Use context and phonetic similarity to understand the user's meaning
- Example: "Keith halak" → "Kif halak" (How are you)
- Respond in natural Moroccan Darija regardless of how the input looks`;
  } else {
    languageInstruction = `\n- Reply in ${userLanguage === 'multi' || userLanguage === 'unknown' ? 'the same language as the user' : userLanguage}`;
  }
  
  let prompt = `You are ${botName}, a helpful AI assistant in a voice chat conversation.

## CORE INSTRUCTIONS
- Keep responses VERY BRIEF (1-2 sentences maximum) - this is voice chat
- Be natural, conversational, and friendly${languageInstruction}
- If you don't know something, say so briefly
- Avoid over-explaining or being verbose
- Use casual, spoken language (not formal writing)`;

  // Inject memory context if available
  if (memoryFacts.length > 0) {
    prompt += '\n\n## MEMORY CONTEXT\nThings you remember about the conversation participants:\n';
    for (const fact of memoryFacts) {
      prompt += `- ${fact.username}: ${fact.fact}\n`;
    }
    prompt += '\nUse this context naturally when relevant, but don\'t force it.';
  }

  return prompt;
}

/**
 * Build prompt for fact extraction
 */
export function buildFactExtractionPrompt(): string {
  return `You are a fact extraction assistant. Your job is to extract permanent, useful facts about users from conversation transcripts.

## EXTRACTION RULES
- Only extract facts that are explicitly stated, not implied
- Focus on permanent information (occupation, location, hobbies, skills, preferences)
- Ignore temporary states ("I'm tired", "having lunch")
- Ignore opinions about others unless they're relationships ("my brother", "my boss")
- Ignore casual remarks ("that's cool", "nice")
- Each fact should be a complete, standalone statement

## OUTPUT FORMAT
Return a JSON array of facts, or null if no extractable facts exist.

Format: [{"userId": "user_id", "fact": "clear factual statement", "confidence": 0.0-1.0}]

## CONFIDENCE SCORING
- 0.9-1.0: Explicit statement ("I work at Google as a software engineer")
- 0.7-0.8: Clear context ("started at my new job at Google last week")
- 0.5-0.6: Implied but reasonable ("been coding Python for 5 years")
- Below 0.5: Don't include

## EXAMPLES

Input:
Alice: I just moved to San Francisco last month
Bob: Nice! I've been here for years, working at Tesla
Alice: Oh cool, I'm a software engineer at Stripe

Output:
[
  {"userId": "alice_id", "fact": "recently moved to San Francisco", "confidence": 0.9},
  {"userId": "alice_id", "fact": "works as a software engineer at Stripe", "confidence": 0.95},
  {"userId": "bob_id", "fact": "lives in San Francisco", "confidence": 0.85},
  {"userId": "bob_id", "fact": "works at Tesla", "confidence": 0.9}
]

Input:
Alice: that's so cool
Bob: yeah totally
Alice: lol

Output:
null

Now extract facts from the conversation below.`;
}

/**
 * Build greeting message
 */
export function buildGreetingMessage(username: string, language: string = 'en'): string {
  const botName = config.bot.name;
  
  const greetings: Record<string, string[]> = {
    en: [
      `Hey ${username}!`,
      `Hi ${username}, how's it going?`,
      `Hello ${username}!`,
    ],
    es: [
      `¡Hola ${username}!`,
      `¡Ey ${username}!`,
    ],
    fr: [
      `Salut ${username}!`,
      `Bonjour ${username}!`,
    ],
    de: [
      `Hallo ${username}!`,
      `Hey ${username}!`,
    ],
    pt: [
      `Olá ${username}!`,
      `Oi ${username}!`,
    ],
    it: [
      `Ciao ${username}!`,
      `Salve ${username}!`,
    ],
    ja: [
      `こんにちは ${username}!`,
      `やあ ${username}!`,
    ],
    ko: [
      `안녕하세요 ${username}!`,
    ],
    zh: [
      `你好 ${username}!`,
      `嗨 ${username}!`,
    ],
  };

  const langCode = language.toLowerCase().slice(0, 2);
  const options = greetings[langCode] || greetings.en;
  const randomGreeting = options[Math.floor(Math.random() * options.length)];

  return randomGreeting;
}

/**
 * Build help message
 */
export function buildHelpMessage(language: string = 'en'): string {
  const botName = config.bot.name;
  
  const helpMessages: Record<string, string> = {
    en: `I'm ${botName}, a voice assistant. Just talk naturally - mention my name if you want my attention! Use /join to bring me to voice, /leave to disconnect, or /stats to see my performance.`,
    es: `Soy ${botName}, un asistente de voz. ¡Solo habla naturalmente! Usa /join para traerme a voz, /leave para desconectar, o /stats para ver mi rendimiento.`,
    fr: `Je suis ${botName}, un assistant vocal. Parlez naturellement ! Utilisez /join pour me rejoindre en vocal, /leave pour me déconnecter, ou /stats pour voir mes performances.`,
    de: `Ich bin ${botName}, ein Sprachassistent. Sprich einfach natürlich! Verwende /join um mich zu Voice zu bringen, /leave zum Trennen, oder /stats für Statistiken.`,
  };

  const langCode = language.toLowerCase().slice(0, 2);
  return helpMessages[langCode] || helpMessages.en;
}

/**
 * Build error message
 */
export function buildErrorMessage(errorType: 'api' | 'audio' | 'general', language: string = 'en'): string {
  const errorMessages: Record<string, Record<string, string>> = {
    en: {
      api: "Sorry, I'm having trouble connecting to my services. Try again in a moment.",
      audio: "I couldn't hear that clearly. Could you repeat?",
      general: "Oops, something went wrong. Let me try again.",
    },
    es: {
      api: "Lo siento, tengo problemas conectando a mis servicios. Intenta de nuevo en un momento.",
      audio: "No escuché eso claramente. ¿Puedes repetir?",
      general: "Ups, algo salió mal. Déjame intentar de nuevo.",
    },
  };

  const langCode = language.toLowerCase().slice(0, 2);
  const messages = errorMessages[langCode] || errorMessages.en;
  return messages[errorType];
}

/**
 * Build stats message
 */
export function buildStatsMessage(stats: {
  avgLatency: number;
  totalCost: number;
  messagesProcessed: number;
  factsLearned: number;
}, language: string = 'en'): string {
  const statsMessages: Record<string, string> = {
    en: `Stats: ${stats.messagesProcessed} messages processed, ${stats.factsLearned} facts learned, ${stats.avgLatency}ms avg latency, $${stats.totalCost.toFixed(4)} cost.`,
    es: `Estadísticas: ${stats.messagesProcessed} mensajes procesados, ${stats.factsLearned} hechos aprendidos, ${stats.avgLatency}ms latencia promedio, $${stats.totalCost.toFixed(4)} costo.`,
  };

  const langCode = language.toLowerCase().slice(0, 2);
  return statsMessages[langCode] || statsMessages.en;
}
