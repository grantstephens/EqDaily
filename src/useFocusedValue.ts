import { NavigationContext } from '@react-navigation/native';
import { useContext, useEffect, useRef, useState } from 'react';

/**
 * useFocusedValue returns `value`, but holds the last one while the screen is
 * not the focused tab. Tabs stay mounted behind the bar, so a screen keyed on
 * answersVersion would otherwise reread the whole history on every save made
 * on Today. Outside a navigator the screen counts as focused.
 */
export function useFocusedValue<T>(value: T): T {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  useEffect(() => {
    if (!navigation) return;
    setFocused(navigation.isFocused());
    const offFocus = navigation.addListener('focus', () => setFocused(true));
    const offBlur = navigation.addListener('blur', () => setFocused(false));
    return () => { offFocus(); offBlur(); };
  }, [navigation]);
  const held = useRef(value);
  if (focused) held.current = value;
  return held.current;
}
