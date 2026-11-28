import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import {
  DRAIN_MS,
  GEMINI_LIVE_URL,
  GEMINI_TRANSLATE_MODEL,
  GeminiSession,
  ROLLOVER_AFTER_MS,
  ROLLOVER_RETRY_MS,
  type GeminiSessionConfig,
} from '@main/translate/geminiSession';
import type { SessionEvents, WebSocketFactory, WebSocketLike } from '@main/translate/openaiSession';

class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen?: () => void;
  onclose?: (code: number, reason: string) => void;
  onmessage?: (data: string) => void;
  onerror?: (err: Error) => void;

  constructor(
    public url: string,
    public headers: Record<string, string>,
  ) {
    FakeWebSocket.instances.push(this);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.onclose?.(code ?? 1000, reason ?? '');
  }
  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  simulateMessage(payload: object): void {
    this.onmessage?.(JSON.stringify(payload));
  }
  serverClose(code: number, reason: string): void {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.(code, reason);
  }
  frames(): Record<string, unknown>[] {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>);
  }
  audioFrames(): string[] {
    return this.frames()
      .map((f) => (f.realtimeInput as { audio?: { data: string } } | undefined)?.audio?.data)
      .filter((d): d is string => d !== undefined);
  }
}

const fakeFactory: WebSocketFactory = (url, headers) => new FakeWebSocket(url, headers);
const ws = (i: number): FakeWebSocket => FakeWebSocket.instances[i]!;
const ready = (w: FakeWebSocket): void => {
  w.simulateOpen();
  w.simulateMessage({ setupComplete: {} });
};
const audioOut = (data: string): object => ({
  serverContent: {
    modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data } }] },
  },
});

describe('GeminiSession', () => {
  let onState: Mock<SessionEvents['onState']>;
  let onAudio: Mock<SessionEvents['onAudio']>;
  let onTranscript: Mock<SessionEvents['onTranscript']>;
  let events: SessionEvents;

  const make = (over: Partial<GeminiSessionConfig> = {}): GeminiSession =>
    new GeminiSession({
      apiKey: 'gm-secret-key',
      targetLang: 'en',
      events,
      wsFactory: fakeFactory,
      ...over,
    });

  beforeEach(() => {
    FakeWebSocket.instances = [];
    onState = vi.fn<SessionEvents['onState']>();
    onAudio = vi.fn<SessionEvents['onAudio']>();
    onTranscript = vi.fn<SessionEvents['onTranscript']>();
    events = { onState, onAudio, onTranscript };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the translate setup on open and audio only after setupComplete', () => {
    const s = make({ inputTranscription: true });
    s.start();
    const w = ws(0);
    expect(w.url).toBe(`${GEMINI_LIVE_URL}?key=gm-secret-key`);
    expect(onState).toHaveBeenCalledWith({ kind: 'connecting' });
    s.appendAudio('AAAA');
    w.simulateOpen();
    expect(w.frames()).toEqual([
      {
        setup: {
          model: GEMINI_TRANSLATE_MODEL,
          generationConfig: {
            responseModalities: ['AUDIO'],
            translationConfig: { targetLanguageCode: 'en', echoTargetLanguage: false },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
      },
    ]);
    s.appendAudio('BBBB');
    expect(w.audioFrames()).toEqual([]);
    w.simulateMessage({ setupComplete: {} });
    expect(w.audioFrames()).toEqual(['AAAA', 'BBBB']);
    expect(w.frames()[1]).toEqual({
      realtimeInput: { audio: { data: 'AAAA', mimeType: 'audio/pcm;rate=24000' } },
    });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'active' }));
    s.appendAudio('CCCC');
    expect(w.audioFrames()).toEqual(['AAAA', 'BBBB', 'CCCC']);
  });

  it('omits input transcription unless requested', () => {
    const s = make();
    s.start();
    ws(0).simulateOpen();
    const setup = ws(0).frames()[0]?.setup as Record<string, unknown>;
    expect('inputAudioTranscription' in setup).toBe(false);
    expect(setup.outputAudioTranscription).toEqual({});
  });

  it('forwards translated audio and both transcripts', () => {
    const s = make({ inputTranscription: true });
    s.start();
    ready(ws(0));
    ws(0).simulateMessage(audioOut('UklGRg=='));
    ws(0).simulateMessage({
      serverContent: {
        inputTranscription: { text: 'Ciao' },
        outputTranscription: { text: 'Hello' },
      },
    });
    expect(onAudio).toHaveBeenCalledWith('UklGRg==');
    expect(onTranscript).toHaveBeenCalledWith({ kind: 'input', text: 'Ciao' });
    expect(onTranscript).toHaveBeenCalledWith({ kind: 'output', text: 'Hello' });
  });

  it('drops input subtitles when input transcription is off', () => {
    const s = make();
    s.start();
    ready(ws(0));
    ws(0).simulateMessage({ serverContent: { inputTranscription: { text: 'Ciao' } } });
    expect(onTranscript).not.toHaveBeenCalled();
  });

  it('treats an invalid key (1007) as fatal and never reconnects', () => {
    vi.useFakeTimers();
    const s = make();
    s.start();
    ws(0).simulateOpen();
    ws(0).serverClose(1007, 'API key not valid. Please pass a valid API key.');
    expect(onState).toHaveBeenLastCalledWith({
      kind: 'error',
      message: 'Gemini: API key not valid. Please pass a valid API key.',
    });
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('never puts the key in an error message', () => {
    const s = make();
    s.start();
    ws(0).serverClose(1008, 'permission denied for gm-secret-key');
    const last = onState.mock.calls.at(-1)?.[0] as { kind: string; message: string };
    expect(last.kind).toBe('error');
    expect(last.message).not.toContain('gm-secret-key');
  });

  it('reconnects after an unexpected close and keeps the audio said meanwhile', () => {
    vi.useFakeTimers();
    const s = make();
    s.start();
    ready(ws(0));
    ws(0).simulateMessage(audioOut('AA=='));
    ws(0).serverClose(1011, 'Internal error');
    expect(onState).toHaveBeenLastCalledWith({ kind: 'reconnecting', attempt: 1 });
    s.appendAudio('LATE');
    vi.advanceTimersByTime(1000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    ready(ws(1));
    expect(ws(1).audioFrames()).toEqual(['LATE']);
  });

  it('reports the cause once reconnects run out', () => {
    vi.useFakeTimers();
    const s = make({ backoff: { baseMs: 10, maxMs: 10, maxAttempts: 2 } });
    s.start();
    for (let i = 0; i < 3; i++) {
      ws(i).serverClose(1011, 'Deadline expired');
      vi.advanceTimersByTime(10);
    }
    expect(onState).toHaveBeenLastCalledWith({
      kind: 'error',
      message: 'reconnect attempts exhausted: Gemini: Deadline expired',
    });
  });

  it('rolls over to a new connection on goAway without dropping audio', () => {
    vi.useFakeTimers();
    const s = make();
    s.start();
    ready(ws(0));
    ws(0).simulateMessage({ goAway: { timeLeft: '50s' } });
    expect(FakeWebSocket.instances).toHaveLength(2);
    s.appendAudio('OLD1');
    expect(ws(0).audioFrames()).toEqual(['OLD1']);
    ready(ws(1));
    s.appendAudio('NEW1');
    expect(ws(1).audioFrames()).toEqual(['NEW1']);
    expect(ws(0).audioFrames()).toEqual(['OLD1']);
    ws(0).simulateMessage(audioOut('TAIL'));
    expect(onAudio).toHaveBeenCalledWith('TAIL');
    expect(ws(0).closed).toBe(false);
    vi.advanceTimersByTime(DRAIN_MS);
    expect(ws(0).closed).toBe(true);
    expect(onState).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'reconnecting' }));
  });

  it('rolls over on its own before the connection lifetime ends', () => {
    vi.useFakeTimers();
    const s = make();
    s.start();
    ready(ws(0));
    vi.advanceTimersByTime(ROLLOVER_AFTER_MS);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('a standby that closes before setup leaves the current connection running', () => {
    vi.useFakeTimers();
    const s = make();
    s.start();
    ready(ws(0));
    ws(0).simulateMessage({ goAway: {} });
    ws(1).serverClose(1011, 'busy');
    s.appendAudio('STILL');
    expect(ws(0).audioFrames()).toEqual(['STILL']);
    expect(onState).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'error' }));
    vi.advanceTimersByTime(ROLLOVER_RETRY_MS);
    expect(FakeWebSocket.instances).toHaveLength(3);
  });

  it('reconnects when the old connection is gone and the standby fails too', () => {
    vi.useFakeTimers();
    const s = make();
    s.start();
    ready(ws(0));
    ws(0).simulateMessage({ goAway: {} });
    ws(0).serverClose(1008, 'session ended');
    expect(onState).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'reconnecting' }));
    s.appendAudio('WAIT');
    ws(1).serverClose(1011, 'busy');
    expect(onState).toHaveBeenLastCalledWith({ kind: 'reconnecting', attempt: 1 });
    vi.advanceTimersByTime(1000);
    ready(ws(2));
    expect(ws(2).audioFrames()).toEqual(['WAIT']);
  });

  it('stop() closes every socket, reports idle and ignores late frames', () => {
    vi.useFakeTimers();
    const s = make();
    s.start();
    ready(ws(0));
    ws(0).simulateMessage({ goAway: {} });
    s.stop();
    expect(ws(0).closed).toBe(true);
    expect(ws(1).closed).toBe(true);
    expect(onState).toHaveBeenLastCalledWith({ kind: 'idle' });
    ws(0).simulateMessage(audioOut('LATE'));
    expect(onAudio).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('reports turn latency from first audio sent to first audio received', () => {
    vi.useFakeTimers();
    const onLatencyMeasured = vi.fn();
    events = { ...events, onLatencyMeasured };
    const s = make();
    s.start();
    ready(ws(0));
    s.appendAudio('AAAA');
    vi.advanceTimersByTime(700);
    ws(0).simulateMessage(audioOut('BBBB'));
    expect(onLatencyMeasured).toHaveBeenCalledWith({ averageMs: 700, sampleCount: 1 });
  });
});
