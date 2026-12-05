import React, { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { useSelector } from "react-redux";
import { selectAuthToken } from "../app/features/authSlice";

export default function AuthGuard({ navigation, children }) {
  const token = useSelector(selectAuthToken);
  useEffect(() => {
    if (!token) navigation.reset({ index: 0, routes: [{ name: "Signin" }] });
  }, [token, navigation]);
  if (!token) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator /></View>;
  return children;
}
