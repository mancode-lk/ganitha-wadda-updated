import React from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import useT from "../app/i18n/useT";
import { useGetMyGradeLeaderboardQuery } from "../app/features/rankApi";

const coins = value => (Number.isFinite(Number(value)) ? Number(value) : 0).toLocaleString();

function PlayerRow({ player, youLabel }) {
  const self = Boolean(player.isLoggedUser || player.isUser);
  const rank = Number(player.rank) || "—";
  return <View style={[styles.row, self && styles.self]}>
    <Text style={styles.rank}>{rank <= 3 ? ["🥇", "🥈", "🥉"][rank - 1] : rank}</Text>
    <Text style={styles.avatar}>{player.gender === "female" ? "👧" : "👦"}</Text>
    <View style={styles.nameBlock}>
      <Text style={styles.name}>{String(player.name || "Student")}{self ? ` (${youLabel})` : ""}</Text>
      <Text style={styles.detail}>🪙 {coins(player.totalCoins ?? player.points)}</Text>
    </View>
  </View>;
}

// The web leaderboard uses DOM/CSS. This native counterpart renders the same API data
// with native views instead of attempting to mount <div> and <span> on Android/iOS.
export default function Leaderboard() {
  const { t } = useT();
  const { data, isLoading, isFetching, error, refetch } = useGetMyGradeLeaderboardQuery(10, { refetchOnMountOrArgChange: true });
  const raw = data?.leaderboard ?? data?.data;
  const players = Array.isArray(raw) ? raw : [];
  const mine = data?.myRank;
  const showMine = mine && !players.some(player => String(player.userId || player._id) === String(mine.userId || mine._id));
  return <LinearGradient colors={["#FAF9FF", "#F3F0FF", "#ECE8FF"]} style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={isFetching && !isLoading} onRefresh={refetch} />}>
      <Text style={styles.title}>🏆 {t("leaderboardTitle")}</Text>
      <Text style={styles.subtitle}>{t("leaderboardKeepLearning")}</Text>
      {isLoading ? <ActivityIndicator size="large" color="#7c3aed" /> : error ? <View style={styles.message}>
        <Text style={styles.name}>{t("resultLoadingFailedTapRetry")}</Text>
        <TouchableOpacity onPress={refetch} style={styles.retry}><Text style={styles.retryText}>{t("tryAgain")}</Text></TouchableOpacity>
      </View> : <>
        {!players.length && !mine && <Text style={styles.subtitle}>{t("leaderboardKeepLearning")}</Text>}
        {players.map((player, index) => <PlayerRow key={String(player.userId || player._id || index)} player={player} youLabel={t("leaderboardYou")} />)}
        {showMine && <PlayerRow player={{ ...mine, isUser: true }} youLabel={t("leaderboardYou")} />}
      </>}
    </ScrollView>
  </LinearGradient>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 }, content: { padding: 18, paddingBottom: 32, gap: 12, width: "100%", maxWidth: 600, alignSelf: "center" },
  title: { fontSize: 28, fontWeight: "800", color: "#4c1d95", textAlign: "center", marginTop: 12 },
  subtitle: { color: "#6d28d9", textAlign: "center", lineHeight: 22, marginBottom: 12 },
  row: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 18, padding: 16, borderWidth: 1, borderColor: "#ddd6fe", gap: 12 },
  self: { backgroundColor: "#ede9fe", borderColor: "#8b5cf6" }, rank: { width: 34, fontSize: 24, fontWeight: "800", color: "#7c3aed", textAlign: "center" },
  avatar: { fontSize: 32 }, nameBlock: { flex: 1 }, name: { color: "#3b2165", fontSize: 16, fontWeight: "700" }, detail: { color: "#6d28d9", marginTop: 5 },
  message: { alignItems: "center", gap: 16, padding: 20 }, retry: { backgroundColor: "#7c3aed", padding: 14, borderRadius: 12 }, retryText: { color: "white", fontWeight: "700" },
});
