import type { LanguageCode } from '../../shared/languages';
import { GEMINI_TRANSLATE_MODEL } from '../../shared/assistant';
import { ExponentialBackoff, type BackoffConfig } from '../util/retryPolicy';
import type { Logger } from '../util/logger';
import {
  MAX_PENDING_AUDIO,
  type SessionEvents,
  type WebSocketFactory,
  type WebSocketLike,
} from './openaiSession';

export const GEMINI_LIVE_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
export { GEMINI_TRANSLATE_MODEL };
export const ROLLOVER_AFTER_MS = 510_000;
export const DRAIN_MS = 5000;
export const HEALTHY_AFTER_MS = 30_000;
export const ROLLOVER_RETRY_MS = 5000;

const INPUT_MIME = 'audio/pcm;rate=24000';
const DEFAULT_BACKOFF: BackoffConfig = { baseMs: 1000, maxMs: 30000, maxAttempts: 5 };
const FATAL_REASON = /api key|permission|billing|not found|not supported|unsupported/i;

export interface GeminiSessionConfig {
  apiKey: string;
  targetLang: LanguageCode;
  events: SessionEvents;
  wsFactory: WebSocketFactory;
  inputTranscription?: boolean;
  backoff?: BackoffConfig;
  logger?: Logger;
}

interface Conn {
  ws: WebSocketLike;
  ready: boolean;
  readyAt: number;
  gotOutput: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const textOf = (v: unknown): string => (isObj(v) && typeof v.text === 'string' ? v.text : '');

export class GeminiSession {
  private primary: Conn | undefined;
  private standby: Conn | undefined;
  private readonly draining = new Set<Conn>();
  private pendingAudio: string[] = [];
  private readonly backoff: ExponentialBackoff;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private rolloverTimer: ReturnType<typeof setTimeout> | undefined;
  private userStopped = false;
  private fatal = false;
  private lastCloseMessage: string | undefined;
  private attemptCount = 0;
  private hasLoggedOverflow = false;
  private turnStartMs: number | undefined;
  private readonly recentLatenciesMs: number[] = [];

  constructor(private readonly cfg: GeminiSessionConfig) {
    this.backoff = new ExponentialBackoff(cfg.backoff ?? DEFAULT_BACKOFF);
  }

  start(): void {
    this.userStopped = false;
    this.fatal = false;
    this.lastCloseMessage = undefined;
    this.hasLoggedOverflow = false;
    this.backoff.reset();
    this.attemptCount = 0;
    this.recentLatenciesMs.length = 0;
    this.turnStartMs = undefined;
    this.connectPrimary();
  }

  appendAudio(base64: string): void {
    const conn = this.primary;
    if (!conn?.ready) {
      if (this.pendingAudio.length >= MAX_PENDING_AUDIO) {
        this.pendingAudio.shift();
        if (!this.hasLoggedOverflow) {
          this.hasLoggedOverflow = true;
          this.cfg.logger?.warn('pending_audio_overflow');
        }
      }
      this.pendingAudio.push(base64);
      return;
    }
    if (this.turnStartMs === undefined) this.turnStartMs = Date.now();
    this.sendAudio(conn, base64);
  }

  stop(): void {
    this.userStopped = true;
    this.clearTimers();
    this.pendingAudio = [];
    this.closeAll(1000, 'client stop');
    this.cfg.events.onState({ kind: 'idle' });
  }

  private connectPrimary(): void {
    this.cfg.events.onState({ kind: 'connecting' });
    this.primary = this.open();
  }

  private open(): Conn {
    const ws = this.cfg.wsFactory(
      `${GEMINI_LIVE_URL}?key=${encodeURIComponent(this.cfg.apiKey)}`,
      {},
    );
    const conn: Conn = { ws, ready: false, readyAt: 0, gotOutput: false };
    ws.onopen = () => this.handleOpen(conn);
    ws.onmessage = (data) => this.handleMessage(conn, data);
    ws.onclose = (code, reason) => this.handleClose(conn, code, reason);
    ws.onerror = (err) => this.handleError(conn, err);
    return conn;
  }

  private handleOpen(conn: Conn): void {
    if (this.userStopped || this.fatal) return;
    this.send(conn, {
      setup: {
        model: GEMINI_TRANSLATE_MODEL,
        generationConfig: {
          responseModalities: ['AUDIO'],
          translationConfig: { targetLanguageCode: this.cfg.targetLang, echoTargetLanguage: false },
        },
        ...(this.cfg.inputTranscription ? { inputAudioTranscription: {} } : {}),
        outputAudioTranscription: {},
      },
    });
  }

  private handleMessage(conn: Conn, raw: string): void {
    if (this.userStopped) return;
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      this.cfg.logger?.warn('malformed_message_ignored');
      return;
    }
    if (!isObj(msg)) return;
    if ('setupComplete' in msg) {
      conn.ready = true;
      conn.readyAt = Date.now();
      this.handleReady(conn);
      return;
    }
    if ('goAway' in msg) {
      if (conn === this.primary) {
        this.cfg.logger?.info('gemini_go_away');
        this.startRollover();
      }
      return;
    }
    const content = isObj(msg.serverContent) ? msg.serverContent : undefined;
    if (!content || conn === this.standby) return;
    const turn = isObj(content.modelTurn) ? content.modelTurn : undefined;
    const parts: unknown[] = Array.isArray(turn?.parts) ? turn.parts : [];
    for (const part of parts) {
      const inline = isObj(part) && isObj(part.inlineData) ? part.inlineData : undefined;
      if (inline && typeof inline.data === 'string' && inline.data.length > 0) {
        this.handleAudio(conn, inline.data);
      }
    }
    const input = textOf(content.inputTranscription);
    if (input && this.cfg.inputTranscription) {
      this.cfg.events.onTranscript({ kind: 'input', text: input });
    }
    const output = textOf(content.outputTranscription);
    if (output) this.cfg.events.onTranscript({ kind: 'output', text: output });
  }

  private handleAudio(conn: Conn, base64: string): void {
    conn.gotOutput = true;
    if (this.lastCloseMessage !== undefined) {
      this.lastCloseMessage = undefined;
      this.backoff.reset();
      this.attemptCount = 0;
    }
    if (this.turnStartMs !== undefined) {
      this.recentLatenciesMs.push(Date.now() - this.turnStartMs);
      if (this.recentLatenciesMs.length > 5) this.recentLatenciesMs.shift();
      const sum = this.recentLatenciesMs.reduce((a, b) => a + b, 0);
      this.cfg.events.onLatencyMeasured?.({
        averageMs: Math.round(sum / this.recentLatenciesMs.length),
        sampleCount: this.recentLatenciesMs.length,
      });
      this.turnStartMs = undefined;
    }
    this.cfg.events.onAudio(base64);
  }

  private handleReady(conn: Conn): void {
    if (this.userStopped || this.fatal) return;
    if (conn === this.standby) {
      const old = this.primary;
      this.primary = conn;
      this.standby = undefined;
      if (old) this.retire(old);
      this.cfg.logger?.info('gemini_rollover_done');
    } else if (conn !== this.primary) {
      return;
    }
    const queued = this.pendingAudio;
    this.pendingAudio = [];
    this.hasLoggedOverflow = false;
    for (const chunk of queued) this.sendAudio(conn, chunk);
    this.armRollover();
    this.cfg.events.onState({ kind: 'active', sinceMs: Date.now() });
  }

  private retire(conn: Conn): void {
    this.draining.add(conn);
    setTimeout(() => {
      if (!this.draining.delete(conn)) return;
      if (conn.ws.readyState !== 3) conn.ws.close(1000, 'rollover');
    }, DRAIN_MS);
  }

  private startRollover(): void {
    if (this.standby || this.userStopped || this.fatal) return;
    this.clearRolloverTimer();
    this.standby = this.open();
  }

  private armRollover(delayMs = ROLLOVER_AFTER_MS): void {
    this.clearRolloverTimer();
    this.rolloverTimer = setTimeout(() => {
      this.rolloverTimer = undefined;
      this.startRollover();
    }, delayMs);
  }

  private handleClose(conn: Conn, code: number, reason: string): void {
    if (this.draining.delete(conn)) return;
    const message = this.scrub(`Gemini: ${reason || `connection closed (${code})`}`);
    const fatal = code === 1007 || FATAL_REASON.test(reason);
    if (conn === this.standby) {
      this.standby = undefined;
      if (this.userStopped || this.fatal) return;
      this.cfg.logger?.warn('gemini_rollover_failed', { code });
      if (fatal) {
        this.fail(message);
      } else if (this.primary) {
        this.armRollover(ROLLOVER_RETRY_MS);
      } else {
        this.lastCloseMessage = message;
        this.scheduleReconnect();
      }
      return;
    }
    if (conn !== this.primary) return;
    this.primary = undefined;
    this.clearRolloverTimer();
    if (this.userStopped || this.fatal) return;
    this.cfg.logger?.warn('gemini_closed', { code });
    if (fatal) {
      this.fail(message);
      return;
    }
    if (this.standby) return;
    if (conn.ready && (conn.gotOutput || Date.now() - conn.readyAt >= HEALTHY_AFTER_MS)) {
      this.backoff.reset();
      this.attemptCount = 0;
    }
    this.lastCloseMessage = message;
    this.scheduleReconnect();
  }

  private handleError(conn: Conn, err: Error): void {
    if (this.userStopped || this.fatal) return;
    this.cfg.logger?.warn('gemini_ws_error', { primary: conn === this.primary });
    if (/Unexpected server response: (401|403|404)\b/.test(err.message)) {
      this.fail(this.scrub(`Gemini: ${err.message}`));
    }
  }

  private fail(message: string): void {
    this.fatal = true;
    this.clearTimers();
    this.pendingAudio = [];
    this.closeAll(1000, 'gemini rejected');
    this.cfg.events.onState({ kind: 'error', message });
  }

  private scheduleReconnect(): void {
    if (!this.backoff.hasNext()) {
      const message = this.lastCloseMessage
        ? `reconnect attempts exhausted: ${this.lastCloseMessage}`
        : 'reconnect attempts exhausted';
      this.cfg.events.onState({ kind: 'error', message });
      return;
    }
    const delay = this.backoff.next();
    this.attemptCount += 1;
    this.cfg.events.onState({ kind: 'reconnecting', attempt: this.attemptCount });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.userStopped || this.fatal) return;
      this.connectPrimary();
    }, delay);
  }

  private sendAudio(conn: Conn, base64: string): void {
    this.send(conn, { realtimeInput: { audio: { data: base64, mimeType: INPUT_MIME } } });
  }

  private send(conn: Conn, payload: object): void {
    if (conn.ws.readyState === 1) conn.ws.send(JSON.stringify(payload));
  }

  private closeAll(code: number, reason: string): void {
    const conns = [this.primary, this.standby, ...this.draining];
    this.primary = undefined;
    this.standby = undefined;
    this.draining.clear();
    for (const c of conns) {
      if (c && c.ws.readyState !== 3) c.ws.close(code, reason);
    }
  }

  private clearRolloverTimer(): void {
    if (this.rolloverTimer !== undefined) {
      clearTimeout(this.rolloverTimer);
      this.rolloverTimer = undefined;
    }
  }

  private clearTimers(): void {
    this.clearRolloverTimer();
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }

  private scrub(text: string): string {
    return this.cfg.apiKey ? text.split(this.cfg.apiKey).join('***') : text;
  }
}
