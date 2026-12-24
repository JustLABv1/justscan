'use client';

import { getWorkScope, type WorkScope } from '@/lib/api';
import { useSyncExternalStore } from 'react';

const WORK_SCOPE_EVENT = 'justscan-work-scope-changed';
const SERVER_SCOPE: WorkScope = { kind: 'personal' };

let cached: WorkScope = SERVER_SCOPE;
let cachedKey = JSON.stringify(SERVER_SCOPE);

/** Same object until the stored scope really changes, as React requires of a snapshot. */
function snapshot(): WorkScope {
  const scope = getWorkScope();
  const key = JSON.stringify(scope);
  if (key !== cachedKey) {
    cached = scope;
    cachedKey = key;
  }
  return cached;
}

function subscribe(notify: () => void) {
  window.addEventListener(WORK_SCOPE_EVENT, notify);
  return () => window.removeEventListener(WORK_SCOPE_EVENT, notify);
}

/**
 * The active workspace. The server cannot know it, so the first paint uses the
 * personal workspace and React switches right after hydration.
 */
export function useWorkScope(): WorkScope {
  return useSyncExternalStore(subscribe, snapshot, () => SERVER_SCOPE);
}
