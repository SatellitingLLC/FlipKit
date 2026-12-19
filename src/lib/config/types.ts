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
  environment: string;
  storage: {
    kind: "supabase";
    label: string;
    configured: boolean;
    note: string;
  };
  /** Public Supabase connection details (URL + anon/publishable key). Null when env vars are missing. */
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
};
