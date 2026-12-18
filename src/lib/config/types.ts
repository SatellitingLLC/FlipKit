export type AppMode = "local" | "connected";

export type ProviderStatus = {
  id: string;
  label: string;
  demo: boolean;
  configured: boolean;
  note: string;
  envVars: string[];
};

export type PublicConfig = {
  appName: "FlipKit";
  version: string;
  mode: AppMode;
  environment: string;
  storage: {
    kind: "indexeddb" | "supabase";
    label: string;
    configured: boolean;
    note: string;
  };
  /** Public Supabase connection details (URL + anon/publishable key). Null in local mode. */
  supabase: {
    url: string;
    anonKey: string;
  } | null;
  providers: {
    ai: ProviderStatus;
    research: ProviderStatus;
    listing: ProviderStatus;
    imageEnhancement: ProviderStatus;
    marketplace: ProviderStatus;
  };
  features: {
    authRequired: boolean;
    localReset: boolean;
    sampleData: boolean;
  };
};
