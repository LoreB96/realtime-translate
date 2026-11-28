import { GEMINI_STT_MODEL, type AssistantErrorCode } from '../../shared/assistant';
import type { LanguageCode } from '../../shared/languages';
import { float32ToPcm16Base64, pcm16Base64ToFloat32 } from '../../shared/util/pcmCodec';
import { Resampler } from '../../shared/util/resampler';
import { GEMINI_LIVE_URL } from '../translate/geminiSession';
import type { WebSocketFactory, WebSocketLike } from '../translate/openaiSession';
import type { Logger } from '../util/logger';
import { ExponentialBackoff, type BackoffConfig } from '../util/retryPolicy';
import { COMMIT_IDLE_MS } from './openaiRealtimeStt';
import type { SttEngineFactory, SttEngineInstance, SttSegment, SttTarget } from './sttTypes';

export const SESSION_RECYCLE_MS = 480_000;
export const RECYCLE_GRACE_MS = 3000;

const IN_RATE = 24000;
const OUT_RATE = 16000;
const INPUT_MIME = `audio/pcm;rate=${OUT_RATE}`;
const MAX_PENDING_PCM = 100;
const MAX_SEGMENT_ID_CHARS = 80;
const DEFAULT_BACKOFF: BackoffConfig = { baseMs: 1000, maxMs: 30000, maxAttempts: 5 };
const KEY_REASON = /api key/i;
const FATAL_REASON = /permission|billing|not found|not supported|unsupported/i;

const LANGUAGE_CODES: Partial<Record<LanguageCode, string>> = {
  cs: 'cs-CZ',
  da: 'da-DK',
  de: 'de-DE',
  el: 'el-GR',
  en: 'en-US',
  es: 'es-ES',
  fi: 'fi-FI',
  fr: 'fr-FR',
  hi: 'hi-IN',
  hu: 'hu-HU',
  id: 'id-ID',
  it: 'it-IT',
  ja: 'ja-JP',
  ko: 'ko-KR',
  nl: 'nl-NL',
  pl: 'pl-PL',
  pt: 'pt-BR',
  ro: 'ro-RO',
  ru: 'ru-RU',
  sv: 'sv-SE',
  th: 'th-TH',
  tr: 'tr-TR',
  uk: 'uk-UA',
  vi: 'vi-VN',
  zh: 'cmn-Hans-CN',
};

type Timer = ReturnType<typeof setTimeout>;

export interface GeminiRealtimeSttConfig {
  apiKey: string;
  model: string;
  target: SttTarget;
  wsFactory: WebSocketFactory;
  onSegment: (s: SttSegment) => void;
  onError: (c: AssistantErrorCode) => void;
  backoff?: BackoffConfig;
  now?: () => number;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
  logger?: Logger;
}

export function buildGeminiSttSetup(model: string, lang: LanguageCode): object {
  const code = LANGUAGE_CODES[lang];
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: { responseModalities: ['TEXT'] },
      inputAudioTranscription: { languageCodes: code ? [code] : [] },
    },
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const textOf = (v: unknown): string => (isObj(v) && typeof v.text === 'string' ? v.text : '');

export class GeminiRealtimeStt implements SttEngineInstance {
  private ws: WebSocketLike | undefined;
  private ready = false;
  private stopped = true;
  private fatal = false;
  private pending: string[] = [];
  private readonly resampler = new Resampler(IN_RATE, OUT_RATE);
  private idleTimer: Timer | undefined;
  private recycleTimer: Timer | undefined;
  private reconnectTimer: Timer | undefined;
  private attemptCount = 0;
  private openedAt = 0;
  private sentSinceEnd = false;
  private recycleWanted = false;
  private connSeq = 0;
  private segSeq = 0;
  private hasText = false;
  private readonly backoff: ExponentialBackoff;

  constructor(private readonly cfg: GeminiRealtimeSttConfig) {
    this.backoff = new ExponentialBackoff(cfg.backoff ?? DEFAULT_BACKOFF);
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.fatal = false;
    this.backoff.reset();
    this.attemptCount = 0;
    this.connect();
  }

  appendPcm(b64: string): void {
    if (this.stopped || this.fatal || b64.length === 0) return;
    const chunk = float32ToPcm16Base64(this.resampler.process(pcm16Base64ToFloat32(b64)));
    if (chunk.length === 0) return;
    this.clearRecycleTimer();
    if (!this.ready) {
      if (this.pending.length >= MAX_PENDING_PCM) this.pending.shift();
      this.pending.push(chunk);
      if (this.ws === undefined && this.reconnectTimer === undefined) this.connect();
      return;
    }
    this.sendAudio(chunk);
    this.armIdleTimer();
  }

  stop(): void {
    this.stopped = true;
    this.clearIdleTimer();
    this.clearRecycleTimer();
    if (this.reconnectTimer !== undefined) {
      this.clear(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    this.pending = [];
    this.closeSocket(1000, 'client stop');
  }

  private connect(): void {
    this.ready = false;
    this.recycleWanted = false;
    this.sentSinceEnd = false;
    this.connSeq += 1;
    this.segSeq = 0;
    this.hasText = false;
    const ws = this.cfg.wsFactory(
      `${GEMINI_LIVE_URL}?key=${encodeURIComponent(this.cfg.apiKey)}`,
      {},
    );
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws === ws && !this.stopped && !this.fatal) {
        ws.send(JSON.stringify(buildGeminiSttSetup(this.cfg.model, this.cfg.target.lang)));
      }
    };
    ws.onmessage = (data) => {
      if (this.ws === ws) this.handleMessage(data);
    };
    ws.onclose = (code, reason) => {
      if (this.ws === ws) this.handleClose(code, reason);
    };
    ws.onerror = (err) => {
      if (this.ws === ws) this.handleError(err);
    };
  }

  private handleMessage(raw: string): void {
    if (this.stopped) return;
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isObj(msg)) return;
    if ('setupComplete' in msg) {
      this.handleReady();
      return;
    }
    if ('goAway' in msg) {
      this.recycleWanted = true;
      return;
    }
    const content = isObj(msg.serverContent) ? msg.serverContent : undefined;
    if (!content) return;
    const { direction } = this.cfg.target;
    const interim = textOf(content.interimInputTranscription);
    if (interim.trim() !== '') {
      this.hasText = true;
      this.cfg.onSegment({
        id: this.segmentId(),
        direction,
        text: interim,
        final: false,
        mode: 'replace',
      });
    }
    if ('inputTranscription' in content) {
      const text = textOf(content.inputTranscription);
      if (text.trim() !== '' || this.hasText) {
        this.cfg.onSegment({ id: this.segmentId(), direction, text, final: true, mode: 'replace' });
      }
      this.segSeq += 1;
      this.hasText = false;
    }
  }

  private handleReady(): void {
    if (this.stopped || this.fatal) return;
    this.ready = true;
    this.openedAt = this.now();
    this.backoff.reset();
    this.attemptCount = 0;
    this.cfg.logger?.info('stt_session_open', {
      streamId: this.cfg.target.streamId,
      model: this.cfg.model,
    });
    const queued = this.pending;
    this.pending = [];
    for (const chunk of queued) this.sendAudio(chunk);
    if (queued.length > 0) this.armIdleTimer();
  }

  private handleClose(code: number, reason: string): void {
    const wasReady = this.ready;
    this.ws = undefined;
    this.ready = false;
    this.clearIdleTimer();
    this.clearRecycleTimer();
    if (this.stopped || this.fatal) return;
    const detail = this.scrub(reason).slice(0, 200);
    this.cfg.logger?.info('stt_session_closed', {
      streamId: this.cfg.target.streamId,
      code,
      ...(detail ? { message: detail } : {}),
    });
    if (KEY_REASON.test(reason)) {
      this.failFatal('key-rejected');
      return;
    }
    if (code === 1007 || FATAL_REASON.test(reason)) {
      this.failFatal('stt-failed');
      return;
    }
    if (wasReady) {
      if (this.pending.length > 0) this.connect();
      return;
    }
    this.pending = [];
    if (!this.backoff.hasNext()) {
      this.cfg.logger?.warn('stt_reconnect_exhausted', { streamId: this.cfg.target.streamId });
      this.fatal = true;
      this.cfg.onError('stt-failed');
      return;
    }
    const delay = this.backoff.next();
    this.attemptCount += 1;
    this.cfg.logger?.info('stt_reconnecting', {
      streamId: this.cfg.target.streamId,
      attempt: this.attemptCount,
      delayMs: delay,
    });
    this.reconnectTimer = this.set(() => {
      this.reconnectTimer = undefined;
      if (this.stopped || this.fatal) return;
      this.connect();
    }, delay);
  }

  private handleError(err: Error): void {
    if (this.stopped) return;
    const m = /Unexpected server response: (\d{3})\b/.exec(err.message);
    const status = m ? Number(m[1]) : undefined;
    this.cfg.logger?.warn('stt_ws_error', {
      streamId: this.cfg.target.streamId,
      ...(status !== undefined ? { status } : {}),
    });
    if (status === 401 || status === 403) this.failFatal('key-rejected');
    else if (status === 404) this.failFatal('stt-failed');
  }

  private failFatal(code: AssistantErrorCode): void {
    if (this.fatal) return;
    this.fatal = true;
    this.clearIdleTimer();
    this.clearRecycleTimer();
    this.pending = [];
    this.cfg.logger?.warn('stt_session_rejected', { code, param: 'unknown' });
    this.closeSocket(1000, 'stt rejected');
    this.cfg.onError(code);
  }

  private sendAudio(chunk: string): void {
    this.send({ realtimeInput: { audio: { data: chunk, mimeType: INPUT_MIME } } });
    this.sentSinceEnd = true;
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    this.idleTimer = this.set(() => {
      this.idleTimer = undefined;
      if (this.stopped || !this.ready) return;
      if (this.sentSinceEnd) {
        this.send({ realtimeInput: { audioStreamEnd: true } });
        this.sentSinceEnd = false;
      }
      if (this.recycleWanted || this.now() - this.openedAt >= SESSION_RECYCLE_MS) {
        this.clearRecycleTimer();
        this.recycleTimer = this.set(() => {
          this.recycleTimer = undefined;
          if (this.stopped || !this.ready || this.sentSinceEnd) return;
          this.cfg.logger?.info('stt_session_recycled', { streamId: this.cfg.target.streamId });
          this.closeSocket(1000, 'recycle');
        }, RECYCLE_GRACE_MS);
      }
    }, COMMIT_IDLE_MS);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== undefined) {
      this.clear(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  private clearRecycleTimer(): void {
    if (this.recycleTimer !== undefined) {
      this.clear(this.recycleTimer);
      this.recycleTimer = undefined;
    }
  }

  private segmentId(): string {
    return `${this.cfg.target.streamId}-gm${this.connSeq}-${this.segSeq}`.slice(
      0,
      MAX_SEGMENT_ID_CHARS,
    );
  }

  private send(payload: object): void {
    const ws = this.ws;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
  }

  private closeSocket(code: number, reason: string): void {
    const ws = this.ws;
    if (ws && ws.readyState !== 3) ws.close(code, reason);
  }

  private scrub(text: string): string {
    return this.cfg.apiKey ? text.split(this.cfg.apiKey).join('***') : text;
  }

  private now(): number {
    return (this.cfg.now ?? Date.now)();
  }

  private set(fn: () => void, ms: number): Timer {
    return (this.cfg.setTimer ?? setTimeout)(fn, ms);
  }

  private clear(t: Timer): void {
    (this.cfg.clearTimer ?? clearTimeout)(t);
  }
}

export function createGeminiSttFactory(deps: {
  apiKey: () => string | undefined;
  wsFactory: WebSocketFactory;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
  logger?: Logger;
}): SttEngineFactory {
  return {
    create(target, onSegment, onError) {
      const apiKey = deps.apiKey();
      if (!apiKey) {
        onError('no-gemini-key');
        return { stop() {} };
      }
      const engine = new GeminiRealtimeStt({
        apiKey,
        model: GEMINI_STT_MODEL,
        target,
        wsFactory: deps.wsFactory,
        onSegment,
        onError,
        ...(deps.setTimer ? { setTimer: deps.setTimer } : {}),
        ...(deps.clearTimer ? { clearTimer: deps.clearTimer } : {}),
        ...(deps.logger ? { logger: deps.logger } : {}),
      });
      engine.start();
      return engine;
    },
  };
}
