/** Server for accounts and sync. The publishable key is meant to be public: it only opens what sign-in and the database rules allow. */
export interface Backend {
  url: string;
  publishableKey: string;
}

const mode = import.meta.env.MODE;

/** Null: this build has no accounts, and the app works on the device only. */
export const BACKEND: Backend | null =
  // The published app has its own project (mytrack-live). Test builds must never use it.
  mode === 'production' ? { url: 'https://bqnimpnieiezjjbmzwts.supabase.co', publishableKey: 'sb_publishable_zXk5h8NU2dr9hS7sGwhnOQ_bwUlj_Ld' }
    : mode === 'offline' ? { url: 'http://127.0.0.1:4390', publishableKey: 'sb_publishable_local' }
      : { url: 'https://qgfmonfncvdxunbwnlil.supabase.co', publishableKey: 'sb_publishable_gbpjd6FElJJNUPEwgdxUFQ_1G1CJH_c' };

/** Test builds use their own storage, so they never touch the data of the published app. */
export const STORAGE_NAME = mode === 'production' ? 'mytrack' : `mytrack-${mode}`;
export const BUILD_LABEL = mode === 'production' ? '' : mode;
