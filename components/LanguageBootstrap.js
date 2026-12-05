import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { useDispatch, useSelector, useStore } from "react-redux";
import { languageApi } from "../app/features/Languageapi";
import { bindLanguageAccount, languageLoaded, languageSaved, languageSyncFailed } from "../app/features/Languageselectionslice";
import { LanguageSynchronizer, languageSession } from "../app/i18n/languageSync";

// Mount once near the root of your app, inside <Provider> and <PersistGate>.
// Explicit onboarding/profile choices are saved before reading account defaults.
export default function LanguageBootstrap() {
  const dispatch = useDispatch();
  const store = useStore();
  const token = useSelector(state => languageSession(state).token);
  const accountId = useSelector(state => languageSession(state).accountId);
  const revision = useSelector(state => state.languageSelection?.revision || 0);
  const pending = useSelector(state => Boolean(state.languageSelection?.pending));
  const synchronizer = useMemo(() => new LanguageSynchronizer({
    read: () => languageSession(store.getState()),
    load: id => dispatch(languageApi.endpoints.getLanguage.initiate(id, { forceRefetch: true, subscribe: false })).unwrap(),
    save: (id, language) => dispatch(languageApi.endpoints.updateLanguage.initiate({ accountId: id, language })).unwrap(),
    apply: (kind, value) => dispatch(({ loaded: languageLoaded, saved: languageSaved, failed: languageSyncFailed })[kind](value)),
  }), [dispatch, store]);

  useEffect(() => {
    dispatch(bindLanguageAccount(token ? accountId : null));
    synchronizer.sync();
  }, [token, accountId, dispatch, synchronizer]);

  useEffect(() => { synchronizer.sync(); }, [revision, pending, synchronizer]);

  useEffect(() => {
    const retry = setInterval(() => synchronizer.sync(), 30000);
    const listener = AppState.addEventListener("change", state => { if (state === "active") synchronizer.sync(); });
    return () => { clearInterval(retry); listener.remove(); };
  }, [synchronizer]);

  return null;
}
