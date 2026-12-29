"use client";

import { useEffect, useState } from "react";
import { Notice } from "@/components/ui/notice";

export type EbayCallbackNotice = {
  tone: "info" | "success" | "warning" | "danger";
  title: string;
  message: string;
};

const EBAY_CONNECTION_FAILED_NOTICE: EbayCallbackNotice = {
  tone: "danger",
  title: "eBay connection failed",
  message: "Something went wrong while connecting eBay. Please try again.",
};

const EBAY_CALLBACK_NOTICES: Record<string, EbayCallbackNotice> = {
  connected: {
    tone: "success",
    title: "eBay connected",
    message: "Your eBay seller account is connected to FlipKit.",
  },
  setup: {
    tone: "info",
    title: "eBay connected — finish setup below",
    message: "Choose your eBay selling policies and warehouse location to finish setup.",
  },
  declined: {
    tone: "danger",
    title: "eBay authorization was declined",
    message:
      "FlipKit was not granted access. Try connecting again and approve access on eBay.",
  },
  invalid_state: {
    tone: "danger",
    title: "eBay link expired; try again",
    message: "Start the connection again from this page.",
  },
  session_expired: {
    tone: "danger",
    title: "Your session expired",
    message: "Sign in again, then restart the eBay connection.",
  },
  config_missing: {
    tone: "warning",
    title: "eBay app setup is incomplete",
    message:
      "FlipKit's eBay app configuration is missing on the server. Try again after the deployment is updated.",
  },
  already_linked: {
    tone: "danger",
    title: "This eBay account is already linked",
    message: "This eBay seller account is already connected to another FlipKit account.",
  },
  missing_code: {
    tone: "danger",
    title: "eBay did not return an authorization code",
    message: "Try connecting your eBay account again.",
  },
};

export function ebayCallbackNotice(code: string): EbayCallbackNotice {
  return EBAY_CALLBACK_NOTICES[code] ?? EBAY_CONNECTION_FAILED_NOTICE;
}

/**
 * Reads the one-time OAuth outcome query param (`?ebay=...`) after mount and
 * clears it from the URL so refreshes do not replay the notice.
 */
export function useEbayCallbackNotice(): EbayCallbackNotice | null {
  const [notice, setNotice] = useState<EbayCallbackNotice | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("ebay");
    if (!code || !code.trim()) return;
    params.delete("ebay");
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
    // Read after hydration so the server-rendered shell stays stable.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotice(ebayCallbackNotice(code.trim()));
  }, []);

  return notice;
}

export function EbayCallbackNoticeBanner({
  notice,
  className,
}: {
  notice: EbayCallbackNotice;
  className?: string;
}) {
  return (
    <div className={className} data-testid="ebay-callback-notice">
      <Notice tone={notice.tone} title={notice.title}>
        {notice.message}
      </Notice>
    </div>
  );
}
