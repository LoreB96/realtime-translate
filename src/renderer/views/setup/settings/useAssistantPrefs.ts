import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  resolveAssistantPrefs,
  type AssistantPrefs,
  type AssistantPrefsPatch,
} from '../../../../shared/assistant';
import { rt } from '../../../ipc/client';
import { logError } from '../shared/controls';

export interface AssistantPrefsApi {
  prefs: AssistantPrefs | null;
  save: (patch: AssistantPrefsPatch) => Promise<void>;
  /** Resolves once every save started so far has finished. */
  settled: () => Promise<unknown>;
  saveFailed: boolean;
  mounted: MutableRefObject<boolean>;
}

/**
 * Assistant prefs for one Settings section: loaded on mount, kept in step with pushes from
 * main (the bar and the transcript window change them too). Every change saves immediately.
 */
export function useAssistantPrefs(): AssistantPrefsApi {
  const [prefs, setPrefs] = useState<AssistantPrefs | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const mounted = useRef(true);
  /** Chain of pending saves: list/test wait for it so they use what was just typed. */
  const pendingSave = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    mounted.current = true;
    // Subscribe first, then fetch: a push that arrives while fetching wins.
    let gotPush = false;
    const off = rt.onAssistantPrefs((p) => {
      gotPush = true;
      setPrefs(p);
    });
    rt.loadPrefs()
      .then((p) => {
        if (mounted.current && !gotPush) setPrefs(resolveAssistantPrefs(p.assistant));
      })
      .catch((e: unknown) => {
        logError('settings', 'loadPrefs', e);
        if (mounted.current && !gotPush) setPrefs(resolveAssistantPrefs(undefined));
      });
    return (): void => {
      mounted.current = false;
      off();
    };
  }, []);

  const save = useCallback((patch: AssistantPrefsPatch): Promise<void> => {
    const run = pendingSave.current.then(async () => {
      try {
        const next = await rt.setAssistantPrefs(patch);
        if (!mounted.current) return;
        setPrefs(next);
        setSaveFailed(false);
      } catch (e) {
        logError('settings', 'setAssistantPrefs', e);
        if (mounted.current) setSaveFailed(true);
      }
    });
    pendingSave.current = run;
    return run;
  }, []);

  const settled = useCallback(() => pendingSave.current, []);
  return { prefs, save, settled, saveFailed, mounted };
}
