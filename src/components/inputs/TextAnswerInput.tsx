import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, View, type ViewInstance } from 'react-native';
import { Button, TextInput } from 'react-native-paper';

import { touchButton } from '../touch';
import { FIELD_MAX_HEIGHT } from '../../domain/keyboardScroll';
import { MAX_TEXT, type Question } from '../../domain/question';
import { useAutosize } from '../../platform/autosize';

type Props = {
  question: Extract<Question, { type: 'text' }>;
  value: string | null;
  onChange: (value: string | null) => void;
  /** Offer a Done button while focused (for the last field, where nothing else closes the keyboard). */
  showDone?: boolean;
};

const IDLE_MS = 800;

/**
 * Free text with a local draft: commits on blur and after 800 ms idle, so
 * autosave does not write on every keystroke, and flushes on unmount so
 * leaving the screen mid-sentence loses nothing.
 */
export function TextAnswerInput({ question, value, onChange, showDone }: Props) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const wrap = useRef<ViewInstance>(null);
  const draftRef = useRef(draft);
  const committed = useRef(value ?? '');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emit = useRef(onChange);
  emit.current = onChange;

  const commit = () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const text = draftRef.current;
    if (text === committed.current) return;
    committed.current = text;
    emit.current(text.trim() === '' ? null : text);
  };

  useEffect(() => {
    const incoming = value ?? '';
    if (incoming !== committed.current) {
      committed.current = incoming;
      draftRef.current = incoming;
      setDraft(incoming);
    }
  }, [value]);

  useEffect(() => () => { if (timer.current) commit(); }, []); // flush a pending edit on unmount

  useAutosize(wrap, draft, FIELD_MAX_HEIGHT);

  const change = (text: string) => {
    draftRef.current = text;
    setDraft(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(commit, IDLE_MS);
  };

  return (
    <View ref={wrap}>
      <TextInput
        testID="text-input"
        mode="outlined"
        // Always multiline so a long entry wraps instead of scrolling sideways. Native
        // then grows the box with its content (up to the cap); on web useAutosize does.
        multiline
        // Enter ends a one-line answer; on a multi-line question it adds a line.
        submitBehavior={question.config.multiline ? 'newline' : 'blurAndSubmit'}
        returnKeyType={question.config.multiline ? 'default' : 'done'}
        contentStyle={{ maxHeight: FIELD_MAX_HEIGHT }}
        maxLength={MAX_TEXT}
        value={draft}
        onChangeText={change}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); commit(); }}
      />
      {showDone && focused && (
        <Button testID="text-done" {...touchButton} style={[touchButton.style, { alignSelf: 'flex-end' }]} onPress={() => Keyboard.dismiss()}>Done</Button>
      )}
    </View>
  );
}
