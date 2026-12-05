import { createSlice } from "@reduxjs/toolkit";

const initialState = { language: "si", accountId: null, pending: false, revision: 0, syncError: false };
const cleanLanguage = value => ["en", "si"].includes(String(value || "").trim().toLowerCase())
  ? String(value).trim().toLowerCase() : null;
const matches = (state, payload) => state.accountId === payload.accountId && (state.revision || 0) === payload.revision;

const languageSelectionSlice = createSlice({
  name: "languageSelection",
  initialState,
  reducers: {
    // An explicit choice stays local until the authenticated account acknowledges it.
    // Server reads use languageLoaded, so a default/stale response cannot erase a choice.
    setLanguage: (state, action) => {
      const payload = action.payload;
      const language = cleanLanguage(typeof payload === "object" ? payload?.language : payload);
      if (!language) return;
      state.language = language;
      if (payload && typeof payload === "object" && "accountId" in payload) state.accountId = payload.accountId || null;
      state.pending = true;
      state.revision = (state.revision || 0) + 1;
      state.syncError = false;
    },
    bindLanguageAccount: (state, action) => {
      const accountId = action.payload || null;
      if ((state.accountId || null) === accountId) return;
      // The onboarding choice belongs to the next login. A prior account's choice does not.
      if (!state.accountId && state.pending && accountId) {
        state.accountId = accountId;
        return;
      }
      return { ...initialState, accountId, revision: (state.revision || 0) + 1 };
    },
    languageLoaded: (state, { payload }) => {
      const language = cleanLanguage(payload.language);
      if (!matches(state, payload) || state.pending || !language) return;
      state.language = language;
      state.syncError = false;
    },
    languageSaved: (state, { payload }) => {
      const language = cleanLanguage(payload.language);
      if (!matches(state, payload) || !language) return;
      state.language = language;
      state.pending = false;
      state.syncError = false;
    },
    languageSyncFailed: (state, { payload }) => {
      if (matches(state, payload)) state.syncError = true;
    },
  },
});

export const { setLanguage, bindLanguageAccount, languageLoaded, languageSaved, languageSyncFailed } = languageSelectionSlice.actions;

export default languageSelectionSlice.reducer;
