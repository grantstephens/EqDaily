import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  DarkTheme as NavigationDarkTheme,
  DefaultTheme as NavigationDefaultTheme,
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  ActivityIndicator,
  Text,
  adaptNavigationTheme,
} from 'react-native-paper';

import type { Store } from './domain/store';
import { createGarminClient } from './garmin/client';
import { createGarminController } from './garmin/controller';
import { GarminProvider } from './GarminContext';
import { clearGarminKey, garminSupported, getGarminKey, setGarminKey } from './platform/garminAccess';
import { loadGarminPrefs, saveGarminPrefs } from './platform/garminPrefs';
import { createGarminLogger } from './garmin/log';
import { readGarminLog, writeGarminLog } from './platform/garminLog';
import { trackScreenView } from './platform/analytics';
import { InsightsScreen } from './screens/Insights';
import { SettingsScreen } from './screens/Settings';
import { TodayScreen } from './screens/Today';
import { openStore } from './storage/openStore';
import { ThemeProvider, useTheme } from './ThemeContext';
import { TrackerProvider } from './TrackerContext';
import { DarkTheme, LightTheme, type Theme } from './theme';

/**
 * Paper's themes (with EqDaily's palette) adapted to react-navigation's Theme shape, so the
 * navigator's chrome matches the Material palette everything else uses.
 */
const { LightTheme: NavLightTheme, DarkTheme: NavDarkTheme } = adaptNavigationTheme({
  reactNavigationLight: NavigationDefaultTheme,
  reactNavigationDark: NavigationDarkTheme,
  materialLight: LightTheme,
  materialDark: DarkTheme,
});

export type TabName = 'Today' | 'Insights' | 'Settings';

const Tab = createBottomTabNavigator();
const navRef = createNavigationContainerRef<Record<TabName, undefined>>();

const TAB_ICONS: Record<TabName, keyof typeof MaterialCommunityIcons.glyphMap> = {
  Today: 'calendar-check-outline',
  Insights: 'chart-line',
  Settings: 'cog-outline',
};

/** Screens render with headerShown: false, so nothing else pads the status bar. */
function withTopInset<P extends object>(Screen: React.ComponentType<P>) {
  return function ScreenWithTopInset(props: P) {
    const { theme } = useTheme();
    return (
      <SafeAreaView edges={['top']} style={[styles.safeArea, { backgroundColor: theme.colors.background }]}>
        <Screen {...props} />
      </SafeAreaView>
    );
  };
}

const TodayTab = withTopInset(TodayScreen);
const InsightsTab = withTopInset(InsightsScreen);
const SettingsTab = withTopInset(SettingsScreen);

export default function App() {
  return (
    <ThemeProvider>
      <AppInner />
    </ThemeProvider>
  );
}

/** Split from App so it can call useTheme() - the provider has to be an ancestor. */
function AppInner() {
  const { theme } = useTheme();
  const [store, setStore] = useState<Store | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const lastScreen = useRef<string | undefined>(undefined);

  /** Tells the (opt-in) usage counter which tab is showing, once per change. */
  const reportScreen = () => {
    const name = navRef.getCurrentRoute()?.name;
    if (name && name !== lastScreen.current) {
      lastScreen.current = name;
      void trackScreenView(name);
    }
  };

  useEffect(() => {
    let cancelled = false;
    openStore().then(
      (opened) => {
        if (cancelled) {
          // .catch, not void: an unhandled rejection here would be a crash on a fast unmount.
          opened.close().catch(() => {});
          return;
        }
        setStore(opened);
      },
      (err: unknown) => {
        if (!cancelled) setFailure(err as Error);
      },
    );
    return () => { cancelled = true; };
  }, []);

  // Injected once so it is a stable reference.
  const now = useMemo(() => () => new Date(), []);
  const statusBarStyle = theme.dark ? 'light' : 'dark';
  // Android only. On web no controller exists, so no fetch, key store or Garmin code path ever runs.
  const garminController = useMemo(() => {
    if (!garminSupported || store === null) return null;
    const logger = createGarminLogger({ read: readGarminLog, write: writeGarminLog }, now);
    const client = createGarminClient({
      fetch: (url, init) => fetch(url, init),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => Date.now(),
      getKey: getGarminKey,
      log: (text) => logger.log(text),
    });
    return createGarminController({
      store, now, client, logger,
      key: { get: getGarminKey, set: setGarminKey, clear: clearGarminKey },
      prefs: { load: loadGarminPrefs, save: saveGarminPrefs },
      schedule: (fn, ms) => { const h = setTimeout(fn, ms); return { cancel: () => clearTimeout(h) }; },
    });
  }, [store, now]);

  if (failure !== null) {
    return (
      <>
        <StatusBar style={statusBarStyle} />
        <ErrorScreen error={failure} theme={theme} />
      </>
    );
  }
  if (store === null) {
    return (
      <>
        <StatusBar style={statusBarStyle} />
        <View style={[styles.centre, { backgroundColor: theme.colors.background }]}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      </>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style={statusBarStyle} />
      <TrackerProvider store={store} now={now}>
        <GarminProvider controller={garminController} supported={garminSupported}>
          <NavigationContainer ref={navRef} theme={theme.dark ? NavDarkTheme : NavLightTheme} onReady={reportScreen} onStateChange={reportScreen}>
            <Tabs />
          </NavigationContainer>
        </GarminProvider>
      </TrackerProvider>
    </SafeAreaProvider>
  );
}

function Tabs() {
  const { theme } = useTheme();
  return (
    <Tab.Navigator
      // Bottom placement keeps the tabs thumb-reachable on a phone, and unobtrusive in a browser.
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: theme.colors.onSecondaryContainer,
        tabBarInactiveTintColor: theme.colors.onSurfaceVariant,
        // On web the bar defaults to 49px, which clips the label under the taller icon pill.
        // Native keeps its default so react-navigation can add the bottom safe-area inset.
        tabBarStyle: {
          backgroundColor: theme.colors.elevation.level2,
          borderTopWidth: 0,
          ...(Platform.OS === 'web' ? { height: 64 } : null),
        },
        tabBarLabelStyle: theme.fonts.labelMedium,
        // The tab item reserves only 24x24 for its icon, so the pill needs a bigger reserved box.
        tabBarIconStyle: styles.tabIconSlot,
        tabBarIcon: ({ focused, color, size }) => (
          <View style={[styles.tabIndicator, focused && { backgroundColor: theme.colors.secondaryContainer }]}>
            <MaterialCommunityIcons name={TAB_ICONS[route.name as TabName]} color={color} size={size} />
          </View>
        ),
        tabBarHideOnKeyboard: true,
      })}
    >
      <Tab.Screen name="Today" component={TodayTab} options={{ tabBarButtonTestID: 'tab-Today' }} />
      <Tab.Screen name="Insights" component={InsightsTab} options={{ tabBarButtonTestID: 'tab-Insights' }} />
      <Tab.Screen name="Settings" component={SettingsTab} options={{ tabBarButtonTestID: 'tab-Settings' }} />
    </Tab.Navigator>
  );
}

function ErrorScreen({ error, theme }: { error: Error; theme: Theme }) {
  return (
    <View style={[styles.centre, { backgroundColor: theme.colors.background }]}>
      <Text variant="titleLarge" style={styles.errorTitle}>EqDaily couldn't open its database</Text>
      <Text variant="bodyMedium" style={styles.errorBody}>{error.message}</Text>
      <Text variant="bodyMedium" style={[styles.errorBody, { color: theme.colors.onSurfaceVariant }]}>
        Your answers are still on this device. Restarting the app is usually enough.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  errorTitle: { marginBottom: 12, textAlign: 'center' },
  errorBody: { textAlign: 'center', marginBottom: 8 },
  tabIconSlot: { width: 64, height: 32 },
  tabIndicator: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', borderRadius: 16 },
});
