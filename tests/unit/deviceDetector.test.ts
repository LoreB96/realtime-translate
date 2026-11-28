import { describe, it, expect } from 'vitest';
import { detectVirtualCables, type DeviceInfo } from '@main/audio/deviceDetector';

const dev = (kind: 'audioinput' | 'audiooutput', label: string, deviceId = label): DeviceInfo => ({
  kind,
  label,
  deviceId,
});

describe('detectVirtualCables', () => {
  it('finds RT Virtual Audio A input/output', () => {
    const devices: DeviceInfo[] = [
      dev('audiooutput', 'RT Cable A Input'),
      dev('audioinput', 'RT Cable A Output'),
      dev('audiooutput', 'Speakers (Realtek)'),
      dev('audioinput', 'Mic (USB)'),
    ];
    const result = detectVirtualCables(devices);
    expect(result.cableA?.playback?.label).toContain('RT Cable A Input');
    expect(result.cableA?.recording?.label).toContain('RT Cable A Output');
  });

  it('finds RT Virtual Audio B input/output', () => {
    const devices: DeviceInfo[] = [
      dev('audiooutput', 'RT Cable B Input'),
      dev('audioinput', 'RT Cable B Output'),
    ];
    const result = detectVirtualCables(devices);
    expect(result.cableB?.playback?.label).toContain('RT Cable B Input');
    expect(result.cableB?.recording?.label).toContain('RT Cable B Output');
  });

  it('handles the Windows adapter suffix without accepting other cable names', () => {
    const devices: DeviceInfo[] = [
      dev('audiooutput', 'RT Cable A Input (RT Virtual Audio)'),
      dev('audioinput', 'RT Cable A Output (RT Virtual Audio)'),
    ];
    const result = detectVirtualCables(devices);
    expect(result.cableA?.playback).toBeDefined();
    expect(result.cableA?.recording).toBeDefined();
  });

  it('returns undefined for missing cables', () => {
    const devices: DeviceInfo[] = [
      dev('audioinput', 'Mic'),
      dev('audiooutput', 'Speakers'),
    ];
    const result = detectVirtualCables(devices);
    expect(result.cableA).toBeUndefined();
    expect(result.cableB).toBeUndefined();
  });

  it('listRealDevices excludes virtual cables', () => {
    const devices: DeviceInfo[] = [
      dev('audioinput', 'Mic (USB)'),
      dev('audioinput', 'RT Cable A Output'),
      dev('audiooutput', 'Speakers'),
      dev('audiooutput', 'RT Cable B Input'),
    ];
    const real = detectVirtualCables(devices).realDevices;
    expect(real.inputs.map((d) => d.label)).toEqual(['Mic (USB)']);
    expect(real.outputs.map((d) => d.label)).toEqual(['Speakers']);
  });

  it('rejects the basic cable and Voicemeeter without exposing them as physical choices', () => {
    const devices: DeviceInfo[] = [
      dev('audiooutput', 'CABLE Input (VB-Audio Virtual Cable)'),
      dev('audioinput', 'CABLE Output (VB-Audio Virtual Cable)'),
      dev('audiooutput', 'Voicemeeter Input'),
      dev('audiooutput', 'Speakers (Realtek)'),
      dev('audioinput', 'Mic (USB)'),
    ];
    const result = detectVirtualCables(devices);
    expect(result.cableA).toBeUndefined();
    expect(result.cableB).toBeUndefined();
    expect(result.realDevices.outputs.map((d) => d.label)).toEqual(['Speakers (Realtek)']);
    expect(result.realDevices.inputs.map((d) => d.label)).toEqual(['Mic (USB)']);
  });

  it('falls back to VB-Audio CABLE-A/B when RT Virtual Audio is not installed', () => {
    const devices: DeviceInfo[] = [
      dev('audiooutput', 'CABLE-A In 16ch (VB-Audio Virtual Cable A)'),
      dev('audiooutput', 'CABLE-A Input (VB-Audio Virtual Cable A)'),
      dev('audioinput', 'CABLE-A Output (VB-Audio Virtual Cable A)'),
      dev('audiooutput', 'CABLE-B Input (VB-Audio Virtual Cable B)'),
      dev('audioinput', 'CABLE-B Output (VB-Audio Virtual Cable B)'),
      dev('audiooutput', 'Speakers (Realtek)'),
      dev('audioinput', 'Mic (USB)'),
    ];
    const result = detectVirtualCables(devices);
    expect(result.cableA?.playback?.label).toBe('CABLE-A Input (VB-Audio Virtual Cable A)');
    expect(result.cableA?.recording?.label).toBe('CABLE-A Output (VB-Audio Virtual Cable A)');
    expect(result.cableB?.playback?.label).toBe('CABLE-B Input (VB-Audio Virtual Cable B)');
    expect(result.cableB?.recording?.label).toBe('CABLE-B Output (VB-Audio Virtual Cable B)');
    expect(result.realDevices.outputs.map((d) => d.label)).toEqual(['Speakers (Realtek)']);
    expect(result.realDevices.inputs.map((d) => d.label)).toEqual(['Mic (USB)']);
  });

  it('uses only our endpoints when legacy endpoints precede them', () => {
    const devices: DeviceInfo[] = [
      dev('audiooutput', 'CABLE-A Input (VB-Audio Cable A)'),
      dev('audioinput', 'CABLE-A Output (VB-Audio Cable A)'),
      dev('audiooutput', 'RT Cable A Input'),
      dev('audioinput', 'RT Cable A Output'),
    ];
    const result = detectVirtualCables(devices);
    expect(result.cableA?.playback?.label).toBe('RT Cable A Input');
    expect(result.cableA?.recording?.label).toBe('RT Cable A Output');
  });

  it("ignores Chromium's 'default'/'communications' pseudo-devices (listed first on Windows)", () => {
    const devices: DeviceInfo[] = [
      { kind: 'audiooutput', deviceId: 'default', label: 'Default - RT Cable A Input' },
      { kind: 'audiooutput', deviceId: 'communications', label: 'Communications - Headset (USB)' },
      { kind: 'audioinput', deviceId: 'default', label: 'Default - Mic (USB)' },
      { kind: 'audioinput', deviceId: 'communications', label: 'Communications - RT Cable B Output' },
      { kind: 'audiooutput', deviceId: 'id-cable-a-in', label: 'RT Cable A Input' },
      { kind: 'audioinput', deviceId: 'id-cable-a-out', label: 'RT Cable A Output' },
      { kind: 'audiooutput', deviceId: 'id-cable-b-in', label: 'RT Cable B Input' },
      { kind: 'audioinput', deviceId: 'id-cable-b-out', label: 'RT Cable B Output' },
      { kind: 'audiooutput', deviceId: 'id-headset', label: 'Headset (USB)' },
      { kind: 'audioinput', deviceId: 'id-mic', label: 'Mic (USB)' },
    ];
    const result = detectVirtualCables(devices);
    expect(result.cableA?.playback?.deviceId).toBe('id-cable-a-in');
    expect(result.cableB?.recording?.deviceId).toBe('id-cable-b-out');
    expect(result.realDevices.inputs.map((d) => d.deviceId)).toEqual(['id-mic']);
    expect(result.realDevices.outputs.map((d) => d.deviceId)).toEqual(['id-headset']);
  });
});
