import React, { useRef, useState } from 'react';
import { PanResponder, View, type LayoutChangeEvent } from 'react-native';
import { useTheme } from 'react-native-paper';

interface Props {
  value: number | null;
  min: number;
  max: number;
  step: number;
  /** Where an unanswered slider lands on its first accessibility adjustment. */
  start?: number;
  onChange: (value: number) => void;
  /** The value under the finger during a drag, and null once it ends. */
  onDrag?: (value: number | null) => void;
  testID?: string;
}

const THUMB = 22;
/** How far a finger may wander and still count as a tap. */
const SLOP = 8;

/**
 * A minimal horizontal slider: a track, a thumb and a PanResponder. Written
 * in-house to avoid a native slider dependency. Exposes adjustable
 * accessibility actions so it is usable without touch.
 *
 * Touch answers only when the finger lifts, and only for a tap or a sideways
 * drag: a swipe meant to scroll the page must not record anything, and a drag
 * must not save every value it passes over.
 */
export function Slider({ value, min, max, step, start, onChange, onDrag, testID }: Props) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const latest = useRef({ value, width, min, max, step, onChange, onDrag });
  latest.current = { value, width, min, max, step, onChange, onDrag };
  const touch = useRef({ startX: 0, sideways: false });

  const fromX = (x: number): number | null => {
    const { width: w, min: lo, max: hi, step: st } = latest.current;
    if (w <= 0) return null;
    const ratio = Math.min(1, Math.max(0, x / w));
    const snapped = lo + Math.round(((hi - lo) * ratio) / st) * st;
    return Number(Math.min(hi, Math.max(lo, snapped)).toFixed(6));
  };

  const preview = (v: number | null) => {
    setDrag(v);
    latest.current.onDrag?.(v);
  };

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => !touch.current.sideways,
      onPanResponderGrant: (e) => {
        touch.current = { startX: e.nativeEvent.locationX, sideways: false };
      },
      onPanResponderMove: (_e, { dx, dy }) => {
        const t = touch.current;
        t.sideways ||= Math.abs(dx) > SLOP && Math.abs(dx) > Math.abs(dy);
        if (t.sideways) preview(fromX(t.startX + dx));
      },
      onPanResponderRelease: (_e, { dx, dy }) => {
        const { startX, sideways } = touch.current;
        preview(null);
        if (!sideways && (Math.abs(dx) > SLOP || Math.abs(dy) > SLOP)) return;
        const next = fromX(startX + dx);
        if (next !== null && next !== latest.current.value) latest.current.onChange(next);
      },
      onPanResponderTerminate: () => preview(null),
    }),
  ).current;

  const shown = drag ?? value;
  const ratio = shown === null ? 0 : (shown - min) / (max - min);
  const adjust = (dir: 1 | -1) => {
    if (value === null) return onChange(start ?? (min + max) / 2);
    onChange(Number(Math.min(max, Math.max(min, value + dir * step)).toFixed(6)));
  };

  return (
    <View
      testID={testID}
      accessibilityRole="adjustable"
      accessibilityValue={{ min, max, now: value ?? undefined }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => adjust(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={{ height: 40, justifyContent: 'center' }}
      {...responder.panHandlers}
    >
      <View style={{ height: 4, borderRadius: 2, backgroundColor: theme.colors.surfaceVariant }} />
      {shown !== null && (
        <>
          <View style={{ position: 'absolute', height: 4, borderRadius: 2, width: ratio * width, backgroundColor: theme.colors.primary }} />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute', width: THUMB, height: THUMB, borderRadius: THUMB / 2,
              left: Math.max(0, ratio * width - THUMB / 2), backgroundColor: theme.colors.primary,
            }}
          />
        </>
      )}
    </View>
  );
}
