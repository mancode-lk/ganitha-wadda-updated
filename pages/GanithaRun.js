import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Platform, Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import { useSelector } from 'react-redux';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { selectAuthToken } from '../app/features/authSlice';
import { BASE_URL } from '../app/api/api';
import { gamePersistenceFor, gameAddress, readGameMessage } from '../app/game/session';

const NativeWebView = Platform.OS === 'web' ? null : require('react-native-webview').WebView;
const newSession = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

export default function GanithaRun({ navigation }) {
  const token = useSelector(selectAuthToken);
  const user = useSelector(state => state.auth?.user || state.user?.user);
  const language = useSelector(state => state.languageSelection?.language || state.language?.language || 'en');
  const accountId = String(user?.id || user?._id || '');
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const web = useRef(null), mounted = useRef(true), ready = useRef(false), exiting = useRef(false), lastHaptic = useRef(0);
  const [retry, setRetry] = useState(0), [loaded, setLoaded] = useState(false), [error, setError] = useState(''), [status, setStatus] = useState('loading');
  const [initialProgress, setInitialProgress] = useState(undefined);
  const session = useMemo(newSession, [accountId, retry]);
  const address = useMemo(() => gameAddress(process.env.EXPO_PUBLIC_GAME_URL || `${BASE_URL}/games/ganitha-run/`, session, Platform.OS !== 'web', Platform.OS === 'web' ? window.location.origin : undefined), [session]);
  const saves = useMemo(() => gamePersistenceFor({ accountId, token, apiUrl: BASE_URL, storage: AsyncStorage, onStatus: value => { if (mounted.current) setStatus(value); } }), [accountId, token, retry]);

  const send = useCallback((type, extra = {}) => {
    const message = { source: 'ganitha-host', version: 1, session, type, ...extra };
    if (Platform.OS === 'web') web.current?.contentWindow?.postMessage(message, address.origin);
    else web.current?.injectJavaScript(`window.__ganithaHostReceive?.(${JSON.stringify(message)});true;`);
  }, [session, address]);
  const exit = useCallback(() => { if (exiting.current) return; exiting.current = true; send('exit'); void saves.flush(); navigation.goBack(); }, [send, saves, navigation]);

  useEffect(() => {
    mounted.current = true; ready.current = false; exiting.current = false;
    setError(''); setLoaded(false); setInitialProgress(undefined);
    let cancelled = false;
    if (!accountId || !token) { setError('Please sign in again to play.'); return; }
    saves.load().then(progress => { if (!cancelled) setInitialProgress(progress); }).catch(() => { if (!cancelled) setError('Please sign in again to load your game.'); });
    return () => { cancelled = true; mounted.current = false; send('pause'); void saves.flush(); };
  }, [accountId, token, retry, saves, send]);

  const receive = useCallback(raw => {
    const message = readGameMessage(raw, session);
    if (!message) return;
    if (message.type === 'ready') {
      if (initialProgress === undefined) return;
      send('init', { accountId, language: ['en', 'si', 'ta'].includes(language) ? language : 'en', ...(initialProgress ? { progress: initialProgress } : {}) });
      ready.current = true; setLoaded(true);
      if (!focused || AppState.currentState === 'background' || AppState.currentState === 'inactive') send('pause');
      void saves.flush();
    } else if (message.type === 'progress' || message.type === 'result') {
      void saves.save(message.progress, message.type === 'result' ? message : undefined).catch(() => { if (mounted.current) setStatus('storage'); });
    } else if (message.type === 'exit') exit();
    else if (message.type === 'error') setError('The game could not start. Please try again.');
    else if (message.type === 'haptic' && Platform.OS !== 'web' && Date.now() - lastHaptic.current > 150) {
      lastHaptic.current = Date.now();
      Vibration.vibrate(message.kind === 'error' ? 40 : message.kind === 'success' ? 25 : 10);
    }
  }, [session, initialProgress, accountId, language, send, saves, navigation, focused, exit]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const listener = event => { if (event.origin === address.origin && event.source === web.current?.contentWindow) receive(event.data); };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [address, receive]);
  useEffect(() => {
    if (ready.current) send(focused ? 'resume' : 'pause');
    const subscription = AppState.addEventListener('change', state => send(state === 'active' && focused ? 'resume' : 'pause'));
    const back = BackHandler.addEventListener('hardwareBackPress', () => { exit(); return true; });
    return () => { subscription.remove(); back.remove(); };
  }, [focused, send, exit]);
  useEffect(() => {
    const timer = setInterval(() => { void saves.flush(); }, 15000);
    return () => clearInterval(timer);
  }, [saves]);
  useEffect(() => {
    if (initialProgress === undefined || loaded || error) return;
    const timeout = setTimeout(() => setError('The game is taking too long to load. Check your connection and try again.'), 45000);
    return () => clearTimeout(timeout);
  }, [initialProgress, loaded, error]);

  const unavailable = () => setError('The game server is unavailable. Check your connection and try again.');
  return <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <View style={styles.bar}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to games" onPress={exit} style={styles.back}><Text style={styles.backText}>‹ Games</Text></Pressable>
      <Text style={styles.title}>Ganitha Run</Text>
      <Text style={styles.save}>{status === 'saved' ? 'Saved' : status === 'offline' || status === 'review' ? 'On device' : status === 'auth' ? 'Sign in to sync' : status === 'storage' ? 'Save failed' : ''}</Text>
    </View>
    <View style={styles.game}>
      {initialProgress !== undefined && !error && (Platform.OS === 'web' ? React.createElement('iframe', {
        key: session, ref: web, src: address.href, title: 'Ganitha Run', allow: 'autoplay; fullscreen',
        sandbox: 'allow-scripts allow-same-origin allow-pointer-lock', onError: unavailable,
        style: { border: 0, width: '100%', height: '100%', display: 'block', background: '#101b27' },
      }) : <NativeWebView key={session} ref={web} source={{ uri: address.href }} style={styles.game}
        originWhitelist={[address.origin]} javaScriptEnabled domStorageEnabled allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false} mixedContentMode="never" setSupportMultipleWindows={false}
        allowFileAccess={false} allowUniversalAccessFromFileURLs={false} thirdPartyCookiesEnabled={false}
        onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url.startsWith(`${address.origin}${address.pathname}`)}
        onMessage={event => receive(event.nativeEvent.data)} onError={unavailable} onHttpError={event => { if (event.nativeEvent.url === address.href) unavailable(); }}
        onRenderProcessGone={() => setError('The game was interrupted. Tap Retry to reopen your saved game.')} />)}
      {(!loaded || Boolean(error)) && <View style={styles.overlay}>
        {error ? <><Text style={styles.error}>{error}</Text><Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={styles.retry}><Text style={styles.backText}>Retry</Text></Pressable></> : <><ActivityIndicator color="#50d8b6" size="large" /><Text style={styles.loading}>Loading your adventure…</Text></>}
      </View>}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#101b27' }, game: { flex: 1 },
  bar: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, backgroundColor: '#101b27' },
  back: { paddingHorizontal: 8, paddingVertical: 9 }, backText: { color: '#f8fafc', fontSize: 15, fontWeight: '700' }, title: { color: '#fff', fontWeight: '700' }, save: { minWidth: 70, color: '#a5cabf', fontSize: 11, textAlign: 'right' },
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: '#101b27', alignItems: 'center', justifyContent: 'center', padding: 28 },
  loading: { color: '#e7edf5', marginTop: 16 }, error: { color: '#fff', textAlign: 'center', fontSize: 16, lineHeight: 24 },
  retry: { backgroundColor: '#176b64', borderRadius: 12, paddingHorizontal: 28, paddingVertical: 12, marginTop: 20 },
});
