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
  /** Public Supabase connection details (URL + anon/publishable key). Null when missing or rejected. */
  supabase: {
    url: string;
    anonKey: string;
  } | null;
  auth: {
    signupEnabled: boolean;
  };
  providers: {
    ai: ProviderStatus;
    research: ProviderStatus;
    listing: ProviderStatus;
    imageEnhancement: ProviderStatus;
    marketplace: ProviderStatus;
  };
};
