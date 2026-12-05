// One serial writer for language preferences. Tokens stay in the host's memory;
// only the account ID, choice and pending revision are persisted in Redux.
export function languageSession(state) {
  const user = state.user?.user || state.auth?.user;
  return {
    token: state.auth?.token || state.auth?.accessToken || null,
    accountId: String(user?._id || user?.id || ""),
    selection: state.languageSelection || {},
  };
}

export class LanguageSynchronizer {
  constructor({ read, load, save, apply }) {
    Object.assign(this, { read, load, save, apply });
    this.flight = null;
    this.requested = false;
    this.loadedSession = null;
  }

  sync() {
    this.requested = true;
    if (!this.flight) {
      this.flight = this.drain().finally(() => {
        this.flight = null;
        if (this.requested) this.sync();
      });
    }
    return this.flight;
  }

  async drain() {
    while (this.requested) {
      this.requested = false;
      const snapshot = this.read();
      const { token, accountId, selection } = snapshot;
      if (!token || !accountId || selection.accountId !== accountId) {
        this.loadedSession = null;
        continue;
      }
      const session = `${accountId}:${token}`;
      if (!selection.pending && this.loadedSession === session) continue;
      const revision = selection.revision || 0;
      try {
        const response = selection.pending
          ? await this.save(accountId, selection.language)
          : await this.load(accountId);
        if (!["en", "si"].includes(response?.language)) throw new Error("Invalid language response");
        const current = this.read();
        if (current.token !== token || current.accountId !== accountId) continue;
        this.loadedSession = session;
        this.apply(selection.pending ? "saved" : "loaded", { accountId, revision, language: response.language });
      } catch {
        const current = this.read();
        if (current.token === token && current.accountId === accountId) this.apply("failed", { accountId, revision });
      }
    }
  }
}
