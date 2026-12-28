import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, View } from 'react-native';
import { Button, Text, TextInput } from 'react-native-paper';
import { touchButton } from '../touch';

import type { Question } from '../../domain/question';
import { parseLooseNumber } from '../../domain/looseNumber';
import { stepValue } from '../../domain/stepper';

type Props = {
  question: Extract<Question, { type: 'number' }>;
  value: number | null;
  onChange: (value: number | null) => void;
};

/** scaled is v in units of the last decimal place, without float noise (0.07 * 100 is 7.000000000000001). */
const scaled = (v: number, f: number) => Number((v * f).toFixed(6));

export function NumberInput({ question, value, onChange }: Props) {
  const { min, max, unit, decimals } = question.config;
  // The nearest storable values inside the bounds: a minimum of 0.5 with no decimals means 1.
  const f = 10 ** decimals;
  const lo = min === undefined ? -Infinity : Math.ceil(scaled(min, f)) / f;
  const hi = max === undefined ? Infinity : Math.floor(scaled(max, f)) / f;
  // Android's decimal pad may have no minus key. In a browser "numeric" would drop the decimal point instead.
  const signed = Platform.OS !== 'web' && (min === undefined || min < 0);
  const opts = { min: lo, max: hi, step: 10 ** -decimals, start: Math.min(hi, Math.max(lo, 0)), decimals };
  const show = (v: number | null) => (v === null ? '' : String(v));
  const [draft, setDraft] = useState(show(value));
  // Only text the user typed is ever saved: right after the date changes, the
  // draft can still be showing the previous day's value.
  const typed = useRef(false);
  useEffect(() => {
    typed.current = false;
    setDraft(show(value));
  }, [value]);

  /** The draft as a saveable number, or null if it does not parse. */
  const read = () => {
    const n = parseLooseNumber(draft, decimals);
    if (n === null) return null;
    return Math.min(hi, Math.max(lo, Math.round(n * f) / f));
  };

  const commit = () => {
    if (!typed.current) return;
    typed.current = false;
    // Only an emptied field means "skip". Text that does not parse ("-", "1e")
    // is a typo: revert it, and leave the saved answer alone.
    if (draft.trim() === '') {
      if (value !== null) onChange(null);
      return;
    }
    const next = read();
    setDraft(show(next ?? value));
    if (next !== null && next !== value) onChange(next);
  };

  // Blur does not fire when the card unmounts (another day is picked while the
  // keyboard is up) or when Android's back button only hides the keyboard.
  const latestCommit = useRef(commit);
  latestCommit.current = commit;
  useEffect(() => {
    const hidden = Keyboard.addListener('keyboardDidHide', () => latestCommit.current());
    return () => {
      hidden.remove();
      latestCommit.current();
    };
  }, []);

  const step = (dir: 1 | -1) => {
    const from = (typed.current ? read() : null) ?? value;
    typed.current = false;
    const next = stepValue(from, dir, opts);
    setDraft(show(next));
    onChange(next);
  };

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Button testID="number-minus" accessibilityLabel="Decrease" compact mode="outlined" {...touchButton} onPress={() => step(-1)}>−</Button>
      <TextInput
        testID="number-input"
        dense
        mode="outlined"
        keyboardType={signed ? 'numeric' : 'decimal-pad'}
        style={{ flex: 1, textAlign: 'center' }}
        value={draft}
        onChangeText={(text) => {
          typed.current = true;
          setDraft(text);
        }}
        onBlur={commit}
        onSubmitEditing={commit}
      />
      <Button testID="number-plus" accessibilityLabel="Increase" compact mode="outlined" {...touchButton} onPress={() => step(1)}>+</Button>
      {unit ? <Text>{unit}</Text> : null}
      {value !== null && <Button testID="number-skip" compact {...touchButton} onPress={() => onChange(null)}>Skip</Button>}
    </View>
  );
}
