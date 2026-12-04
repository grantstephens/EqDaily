import React, { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';

import type { GarminController, GarminSnapshot } from './garmin/controller';

export interface GarminValue { supported: boolean; controller: GarminController | null; snapshot: GarminSnapshot | null }

const Ctx = createContext<GarminValue | null>(null);
const noSubscribe = () => () => {};
const noSnapshot = () => null;

/**
 * GarminProvider exposes the Garmin controller and its snapshot. `controller` is null where Garmin cannot
 * run (web) or before the store opens; `supported` says which, so Settings can explain.
 */
export function GarminProvider({ controller, supported, children }: { controller: GarminController | null; supported: boolean; children: React.ReactNode }) {
  const snapshot = useSyncExternalStore(controller ? controller.subscribe : noSubscribe, controller ? controller.snapshot : noSnapshot);
  useEffect(() => { void controller?.init(); }, [controller]);
  const value = useMemo(() => ({ supported, controller, snapshot }), [supported, controller, snapshot]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** useGarmin is null outside a provider, so screens rendered without one (most tests) see no Garmin at all. */
export function useGarmin(): GarminValue | null { return useContext(Ctx); }
