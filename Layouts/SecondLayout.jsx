import React from "react";
import { View, StyleSheet, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import TopBar from "../components/TopBar";
import BottomNavigation from "../components/BottomNavigation";
import AuthGuard from "../components/AuthGuard";

const PURPLE_BG = "#6764FF";
const PAGE_BG   = "#EDE9FE";

export default function SecondLayout({ children, navigation }) {
  return (
    <AuthGuard navigation={navigation}>
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>

      <View style={styles.topBarArea}>
        <TopBar />
      </View>

      <View style={styles.contentArea}>
        {children}
      </View>

      <View style={styles.bottomArea}>
        <BottomNavigation navigation={navigation} />
      </View>

    </SafeAreaView>
    </AuthGuard>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: PAGE_BG,
  },
  topBarArea: {
    backgroundColor: PURPLE_BG,
  },
  contentArea: {
    flex: 1,
    ...Platform.select({
      web: {
        overflow: "hidden",
      },
    }),
  },
  bottomArea: {
    backgroundColor: PURPLE_BG,
  },
});
