import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  GeminiRealtimeStt,
  RECYCLE_GRACE_MS,
  SESSION_RECYCLE_MS,
  buildGeminiSttSetup,
  createGeminiSttFactory,
  type GeminiRealtimeSttConfig,
} from '@main/stt/geminiRealtimeStt';
import { COMMIT_IDLE_MS } from '@main/stt/openaiRealtimeStt';
import { GEMINI_LIVE_URL } from '@main/translate/geminiSession';
import type { WebSocketFactory, WebSocketLike } from '@main/translate/openaiSession';
import type { SttSegment, SttTarget } from '@main/stt/sttTypes';
import type { AssistantErrorCode } from '@shared/assistant';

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
  serverClose(code: number, reason = ''): void {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.(code, reason);
  }
  frames(): Record<string, unknown>[] {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>);
  }
  audio(): { data: string; mimeType: string }[] {
    return this.frames()
      .map(
        (f) =>
          (f.realtimeInput as { audio?: { data: string; mimeType: string } } | undefined)?.audio,
      )
      .filter((a): a is { data: string; mimeType: string } => a !== undefined);
  }
  streamEnds(): number {
    return this.frames().filter(
      (f) => (f.realtimeInput as { audioStreamEnd?: boolean } | undefined)?.audioStreamEnd === true,
    ).length;
  }
}

const fakeFactory: WebSocketFactory = (url, headers) => new FakeWebSocket(url, headers);
const ws = (i: number): FakeWebSocket => FakeWebSocket.instances[i]!;
const pcm = (ms: number): string => Buffer.alloc(ms * 48, 1).toString('base64');
const target: SttTarget = { streamId: 'pass-A', direction: 'A', lang: 'it' };

function make(over: Partial<GeminiRealtimeSttConfig> = {}) {
  const segments: SttSegment[] = [];
  const errors: AssistantErrorCode[] = [];
  const stt = new GeminiRealtimeStt({
    apiKey: 'gm-key',
    model: 'gemini-3.5-transcribe-live',
    target,
    wsFactory: fakeFactory,
    onSegment: (s) => segments.push(s),
    onError: (c) => errors.push(c),
    ...over,
  });
  return { stt, segments, errors };
}

const ready = (w: FakeWebSocket): void => {
  w.simulateOpen();
  w.simulateMessage({ setupComplete: {} });
};

describe('GeminiRealtimeStt', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens the Live API with the transcription model and the stream language', () => {
    const { stt } = make();
    stt.start();
    expect(ws(0).url).toBe(`${GEMINI_LIVE_URL}?key=gm-key`);
    ws(0).simulateOpen();
    expect(ws(0).frames()[0]).toEqual({
      setup: {
        model: 'models/gemini-3.5-transcribe-live',
        generationConfig: { responseModalities: ['TEXT'] },
        inputAudioTranscription: { languageCodes: ['it-IT'] },
      },
    });
  });

  it('lets the service detect a language it has no code for', () => {
    expect(buildGeminiSttSetup('m', 'af')).toMatchObject({
      setup: { inputAudioTranscription: { languageCodes: [] } },
    });
  });

  it('queues audio until setup completes, then sends it resampled to 16 kHz', () => {
    const { stt } = make();
    stt.start();
    stt.appendPcm(pcm(40));
    ws(0).simulateOpen();
    expect(ws(0).audio()).toEqual([]);
    ws(0).simulateMessage({ setupComplete: {} });
    const sent = ws(0).audio();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.mimeType).toBe('audio/pcm;rate=16000');
    const bytes = Buffer.from(sent[0]!.data, 'base64').length;
    expect(bytes).toBeGreaterThan(1200);
    expect(bytes).toBeLessThan(1300);
  });

  it('ends the audio turn once speech pauses', () => {
    const { stt } = make();
    stt.start();
    ready(ws(0));
    stt.appendPcm(pcm(40));
    stt.appendPcm(pcm(40));
    expect(ws(0).streamEnds()).toBe(0);
    vi.advanceTimersByTime(COMMIT_IDLE_MS);
    expect(ws(0).streamEnds()).toBe(1);
    vi.advanceTimersByTime(COMMIT_IDLE_MS);
    expect(ws(0).streamEnds()).toBe(1);
  });

  it('shows interim text live and finalizes it, then starts a new segment', () => {
    const { stt, segments } = make();
    stt.start();
    ready(ws(0));
    ws(0).simulateMessage({ serverContent: { interimInputTranscription: { text: 'Buongiorno' } } });
    ws(0).simulateMessage({
      serverContent: { inputTranscription: { text: 'Buongiorno a tutti.' } },
    });
    ws(0).simulateMessage({ serverContent: { interimInputTranscription: { text: 'Iniziamo' } } });
    expect(segments.map((s) => [s.id, s.text, s.final, s.mode])).toEqual([
      ['pass-A-gm1-0', 'Buongiorno', false, 'replace'],
      ['pass-A-gm1-0', 'Buongiorno a tutti.', true, 'replace'],
      ['pass-A-gm1-1', 'Iniziamo', false, 'replace'],
    ]);
  });

  it('an invalid key is fatal: key-rejected and no reconnect', () => {
    const { stt, errors } = make();
    stt.start();
    ws(0).simulateOpen();
    ws(0).serverClose(1007, 'API key not valid. Please pass a valid API key.');
    expect(errors).toEqual(['key-rejected']);
    stt.appendPcm(pcm(40));
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('a rejected setup is fatal: stt-failed', () => {
    const { stt, errors } = make();
    stt.start();
    ws(0).simulateOpen();
    ws(0).serverClose(1007, 'Request contains an invalid argument.');
    expect(errors).toEqual(['stt-failed']);
  });

  it('after a normal close it reconnects only when speech resumes', () => {
    const { stt, errors } = make();
    stt.start();
    ready(ws(0));
    ws(0).serverClose(1000, '');
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    stt.appendPcm(pcm(40));
    expect(FakeWebSocket.instances).toHaveLength(2);
    ready(ws(1));
    expect(ws(1).audio()).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it('retries with backoff when setup never completes, then reports stt-failed', () => {
    const { stt, errors } = make({ backoff: { baseMs: 10, maxMs: 10, maxAttempts: 2 } });
    stt.start();
    for (let i = 0; i < 3; i++) {
      ws(i).serverClose(1011, 'Internal error');
      vi.advanceTimersByTime(10);
    }
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(errors).toEqual(['stt-failed']);
  });

  it('recycles an old session during a pause, before the 10-minute limit', () => {
    let now = 0;
    const { stt } = make({ now: () => now });
    stt.start();
    ready(ws(0));
    now = SESSION_RECYCLE_MS;
    stt.appendPcm(pcm(40));
    vi.advanceTimersByTime(COMMIT_IDLE_MS);
    expect(ws(0).closed).toBe(false);
    vi.advanceTimersByTime(RECYCLE_GRACE_MS);
    expect(ws(0).closed).toBe(true);
    stt.appendPcm(pcm(40));
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('does not recycle while the user keeps talking', () => {
    let now = 0;
    const { stt } = make({ now: () => now });
    stt.start();
    ready(ws(0));
    now = SESSION_RECYCLE_MS;
    stt.appendPcm(pcm(40));
    vi.advanceTimersByTime(COMMIT_IDLE_MS);
    stt.appendPcm(pcm(40));
    vi.advanceTimersByTime(RECYCLE_GRACE_MS - 1);
    expect(ws(0).closed).toBe(false);
  });

  it('stop() closes the socket and drops queued audio', () => {
    const { stt } = make();
    stt.start();
    stt.appendPcm(pcm(40));
    stt.stop();
    expect(ws(0).closed).toBe(true);
    stt.appendPcm(pcm(40));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});

describe('createGeminiSttFactory', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
  });

  it('without a key reports no-gemini-key and returns an idle instance', () => {
    const errors: AssistantErrorCode[] = [];
    const f = createGeminiSttFactory({ apiKey: () => undefined, wsFactory: fakeFactory });
    const inst = f.create(
      target,
      () => undefined,
      (c) => errors.push(c),
    );
    expect(errors).toEqual(['no-gemini-key']);
    expect(inst.appendPcm).toBeUndefined();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('with a key starts an engine', () => {
    const f = createGeminiSttFactory({ apiKey: () => 'gm-key', wsFactory: fakeFactory });
    const inst = f.create(
      target,
      () => undefined,
      () => undefined,
    );
    expect(inst.appendPcm).toBeTypeOf('function');
    expect(FakeWebSocket.instances).toHaveLength(1);
    inst.stop();
  });
});
