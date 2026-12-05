import React, { useState, useCallback } from "react";
import { View, ActivityIndicator, StyleSheet } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { Provider } from "react-redux";
import { PersistGate } from "redux-persist/integration/react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useFonts, NotoSerifSinhala_400Regular, NotoSerifSinhala_700Bold } from "@expo-google-fonts/noto-serif-sinhala";
import store, { persistor } from "./app/features/store";
import { selectAuthToken } from "./app/features/authSlice";
import { NAV_PERSISTENCE_KEY, safeNavigationState } from "./app/navigation/session";
import AuthGuard from "./components/AuthGuard";
import LanguageBootstrap from "./components/LanguageBootstrap";

import SplashScreen from "./pages/SplashScreen";
import SelectLanguagePage from "./pages/SelectLanguagePage";
import SignupScreen from "./pages/SignupScreen";
import SignInScreen from "./pages/SignInScreen";
import OtpScreen from "./pages/OtpScreen";
import ResetPasswordScreen1 from "./pages/ResetPasswordScreen1";
import ForgotPasswordOtp from "./pages/Forgotpasswordotp";
import ResetPasswordScreen2 from "./pages/ResetPasswordScreen2";
import Notice from "./pages/Notice";
import ChooseAvatar from "./pages/ChooseAvatar";
import Home from "./pages/Home";

import RootLayout from "./Layouts/RootLayout";
import SecondLayout from "./Layouts/SecondLayout";

import ShortzMenu from "./pages/ShortzMenu";
import Live from "./pages/Live";
import Recording from "./pages/Recording";
import Game from "./pages/Game";
import GanithaRun from "./pages/GanithaRun";
import ParentPage from "./pages/Parentpage";
import Result from "./pages/Result";
import Attendance from "./pages/Attendance";
import ViewShortLessonsScreen from "./pages/Viewshortlessonsscreen";
import ShortVideoScreen from "./pages/Shortvideoscreen"
import ActivityFlowScreen from "./pages/ActivityFlowScreen";
import ViewRecording from "./pages/Viewrecording";
import Profile from "./pages/Profile";
import Leaderboard from "./pages/Leaderboard";
import DailyQuizz from "./pages/Dailyquizz";
import FiveHundredPapers from "./pages/FiveHundredPapers";
import LessonByLesson from "./pages/Lessonbylesson";
import PastPaper from "./pages/Pastpaper";
import DailyQuizzmenu from "./pages/DailyQuizzMenu"
import FiveHundredPaperMenu from "./pages/FiveHundredPapersmenu";
import LessonByLessonMenu from "./pages/lessonByLessonMenu";
import PastPaperMenu from "./pages/PastpaperMenu";
import Paperpage from "./pages/paperpage";
import ReviewPage from "./pages/ReviewPage";
import ChooseAvatarPage from "./pages/ChooseAvatarPage";
import Battle from "./pages/Battle";

// ─────────────────────────────────────────────────────────────────────────────
// Navigation state persistence key.
// Bump the version suffix (V1 → V2) if you ever restructure your stack so
// old saved states don't conflict with the new screen names.
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// clearNavState — call this on explicit logout so the next app open
// starts at the default screen instead of resuming a protected screen.
//
// Usage in your logout handler:
//   import { clearNavState } from "../App";
//   await clearNavState();
//   dispatch(clearAuth());
// ─────────────────────────────────────────────────────────────────────────────
export const clearNavState = async () => {
  try {
    await AsyncStorage.removeItem(NAV_PERSISTENCE_KEY);
  } catch (e) {
    console.warn("[NavPersist] Failed to clear nav state:", e);
  }
};

const Stack = createNativeStackNavigator();

export default function App() {
  const [fontsLoaded, fontError] = useFonts({ NotoSerifSinhala_400Regular, NotoSerifSinhala_700Bold });
  const [initialNavState, setInitialNavState] = useState(undefined);

  // PersistGate calls this after auth rehydration, so stale private routes cannot bypass sign-in.
  const restoreNavState = useCallback(async () => {
      try {
        const savedStateString = await AsyncStorage.getItem(NAV_PERSISTENCE_KEY);
        const authenticated = Boolean(selectAuthToken(store.getState()));
        const restored = savedStateString ? safeNavigationState(JSON.parse(savedStateString), authenticated) : undefined;
        setInitialNavState(restored || (authenticated ? { index: 0, routes: [{ name: "home" }] } : undefined));
      } catch (e) {
        console.warn("[NavPersist] Failed to restore nav state:", e);
      }
  }, []);

  // ── Persist nav state on every screen change ────────────────────────────────
  const onNavStateChange = useCallback(async (state) => {
    try {
      if (state) {
        const safeState = safeNavigationState(state, Boolean(selectAuthToken(store.getState())));
        if (safeState) await AsyncStorage.setItem(NAV_PERSISTENCE_KEY, JSON.stringify(safeState));
      }
    } catch (e) {
      console.warn("[NavPersist] Failed to save nav state:", e);
    }
  }, []);

  if (!fontsLoaded && !fontError) return <View style={styles.loadingContainer}><ActivityIndicator size="large" /></View>;

  return (
    <SafeAreaProvider>
    <Provider store={store}>
      <PersistGate loading={<View style={styles.loadingContainer}><ActivityIndicator size="large" /></View>} persistor={persistor} onBeforeLift={restoreNavState}>
        <NavigationContainer
          initialState={initialNavState}
          onStateChange={onNavStateChange}
        >
          <LanguageBootstrap />
          <Stack.Navigator screenOptions={{ headerShown: false }}>

            {/* ── Auth / Onboarding screens (RootLayout) ───────────────────── */}

            <Stack.Screen name="Splash">
              {(props) => (
                <RootLayout>
                  <SplashScreen {...props} />
                </RootLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="SelectLanguage">
              {(props) => (
                <RootLayout>
                  <SelectLanguagePage {...props} />
                </RootLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="Signup">
              {(props) => (
                <RootLayout>
                  <SignupScreen {...props} />
                </RootLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="Signin">
              {(props) => (
                <RootLayout>
                  <SignInScreen {...props} />
                </RootLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="Otp">
              {(props) => (
                <RootLayout>
                  <OtpScreen {...props} />
                </RootLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="ResetPassword1">
              {(props) => (
                <RootLayout>
                  <ResetPasswordScreen1 {...props} />
                </RootLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="ForgotPasswordOtp">
              {(props) => (
                <RootLayout>
                  <ForgotPasswordOtp {...props} />
                </RootLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="ResetPasswordScreen2">
              {(props) => (
                <RootLayout>
                  <ResetPasswordScreen2 {...props} />
                </RootLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="Notice">
              {(props) => (
                <AuthGuard navigation={props.navigation}>
                <RootLayout>
                  <Notice {...props} />
                </RootLayout>
                </AuthGuard>
              )}
            </Stack.Screen>

            <Stack.Screen name="ChooseAvatar">
              {(props) => (
                <AuthGuard navigation={props.navigation}>
                <RootLayout>
                  <ChooseAvatar {...props} />
                </RootLayout>
                </AuthGuard>
              )}
            </Stack.Screen>

            {/* ── Main app screens (SecondLayout) ──────────────────────────── */}

            <Stack.Screen name="home">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Home {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="shortz">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <ShortzMenu {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="live">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Live {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="recording">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Recording {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="game">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Game {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="GanithaRun" options={{ gestureEnabled: false, statusBarStyle: "light" }}>
              {(props) => <AuthGuard navigation={props.navigation}><GanithaRun {...props} /></AuthGuard>}
            </Stack.Screen>

            <Stack.Screen name="parent">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <ParentPage {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="result">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Result {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="attendance">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Attendance {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="ViewShortLessons">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <ViewShortLessonsScreen {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="ShortVideo">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <ShortVideoScreen {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="ActivityFlow">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <ActivityFlowScreen {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="viewrecording">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <ViewRecording {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="profile">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Profile {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="Leaderboard">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Leaderboard {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="DailyPapers">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <DailyQuizz {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="DailyQuizz">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <DailyQuizz {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="FiveHundredPapers">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <FiveHundredPapers {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="LessonByLesson">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <LessonByLesson {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="PastPaper">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <PastPaper {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="DailyQuizzMenu">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <DailyQuizzmenu {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="FiveHundredPaperMenu">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <FiveHundredPaperMenu {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="LessonByLessonMenu">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <LessonByLessonMenu {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="PastPaperMenu">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <PastPaperMenu {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="paperpage">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Paperpage {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="reviewpage">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <ReviewPage {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="chooseavatarpage">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <ChooseAvatarPage {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

            <Stack.Screen name="battle">
              {(props) => (
                <SecondLayout navigation={props.navigation}>
                  <Battle {...props} />
                </SecondLayout>
              )}
            </Stack.Screen>

          </Stack.Navigator>
        </NavigationContainer>
      </PersistGate>
    </Provider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#ffffff", // match your splash screen background color
  },
});
