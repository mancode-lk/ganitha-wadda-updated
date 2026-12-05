import { Platform } from "react-native";
import { normalizeApiUrl } from "./url";

const rawEnvUrl = Platform.OS === "android"
  ? process.env.EXPO_PUBLIC_ANDROID_API_URL || process.env.EXPO_PUBLIC_API_URL
  : process.env.EXPO_PUBLIC_API_URL;

export const BASE_URL = normalizeApiUrl(rawEnvUrl);
