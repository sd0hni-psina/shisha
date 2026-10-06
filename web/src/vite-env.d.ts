/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Dev build only: access token from `make token` until slice 1 brings the login (tech.md §14 v3). */
  readonly VITE_DEV_ACCESS_TOKEN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
