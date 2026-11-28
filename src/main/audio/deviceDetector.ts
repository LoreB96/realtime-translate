export interface DeviceInfo {
  kind: 'audioinput' | 'audiooutput';
  label: string;
  deviceId: string;
}

export interface CablePair {
  playback?: DeviceInfo;
  recording?: DeviceInfo;
}

export interface DetectionResult {
  cableA?: CablePair;
  cableB?: CablePair;
  realDevices: { inputs: DeviceInfo[]; outputs: DeviceInfo[] };
}

// Match the complete endpoint name (Windows may append the adapter name in brackets).
const A_PLAYBACK = /^RT Cable A Input(?:\s*\([^)]*\))?$/i;
const A_RECORDING = /^RT Cable A Output(?:\s*\([^)]*\))?$/i;
const B_PLAYBACK = /^RT Cable B Input(?:\s*\([^)]*\))?$/i;
const B_RECORDING = /^RT Cable B Output(?:\s*\([^)]*\))?$/i;
const VB_A_PLAYBACK = /CABLE[-\s]?A.*Input|VB-?Audio.*Cable[-\s]?A.*Input/i;
const VB_A_RECORDING = /CABLE[-\s]?A.*Output|VB-?Audio.*Cable[-\s]?A.*Output/i;
const VB_B_PLAYBACK = /CABLE[-\s]?B.*Input|VB-?Audio.*Cable[-\s]?B.*Input/i;
const VB_B_RECORDING = /CABLE[-\s]?B.*Output|VB-?Audio.*Cable[-\s]?B.*Output/i;
// Legacy endpoints remain installed but must never appear as physical-device choices.
const LEGACY_VIRTUAL = /CABLE[-\s]?[AB]|VB-?Audio.*Cable|^CABLE\s+(Input|Output)|voicemeeter/i;

/** Legacy virtual endpoints are never offered as a microphone or headset. */
export function isLegacyVirtualDeviceLabel(label: string): boolean {
  return LEGACY_VIRTUAL.test(label);
}

const isVirtual = (label: string): boolean =>
  /^RT Cable [AB]\b/i.test(label) || isLegacyVirtualDeviceLabel(label);

export function detectVirtualCables(rawDevices: DeviceInfo[]): DetectionResult {
  // Chromium on Windows lists 'default'/'communications' pseudo-entries ("Default - RT Cable A
  // Input (...)") ahead of the concrete endpoints. They follow whatever Windows currently
  // has as default, so selecting one silently re-routes a direction (or loops RT Cable A back
  // into the mic) when the user changes the Windows default for the call app.
  const devices = rawDevices.filter(
    (d) => d.deviceId !== 'default' && d.deviceId !== 'communications',
  );
  const findOne = (kind: 'audioinput' | 'audiooutput', re: RegExp): DeviceInfo | undefined =>
    devices.find((d) => d.kind === kind && re.test(d.label));

  const buildPair = (
    playback: DeviceInfo | undefined,
    recording: DeviceInfo | undefined,
  ): CablePair | undefined => {
    if (!playback && !recording) return undefined;
    return {
      ...(playback ? { playback } : {}),
      ...(recording ? { recording } : {}),
    };
  };

  const cableA =
    buildPair(findOne('audiooutput', A_PLAYBACK), findOne('audioinput', A_RECORDING)) ??
    buildPair(findOne('audiooutput', VB_A_PLAYBACK), findOne('audioinput', VB_A_RECORDING));
  const cableB =
    buildPair(findOne('audiooutput', B_PLAYBACK), findOne('audioinput', B_RECORDING)) ??
    buildPair(findOne('audiooutput', VB_B_PLAYBACK), findOne('audioinput', VB_B_RECORDING));

  const inputs = devices.filter((d) => d.kind === 'audioinput' && !isVirtual(d.label));
  const outputs = devices.filter((d) => d.kind === 'audiooutput' && !isVirtual(d.label));

  const result: DetectionResult = { realDevices: { inputs, outputs } };
  if (cableA) result.cableA = cableA;
  if (cableB) result.cableB = cableB;
  return result;
}
