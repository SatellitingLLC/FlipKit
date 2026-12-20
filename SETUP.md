# FlipKit Deployment Setup (Vercel + Supabase)

FlipKit is a deployed Next.js app. Configure environment variables in Vercel and
test on preview or production deployments — there is no local setup path. Secrets
stay server-side; never commit `.env` files or real credentials.

## 1. Supabase set (required)

Supabase provides authentication, Postgres storage, and private photo storage.

1. Create a project in the [Supabase dashboard](https://supabase.com/dashboard).
2. Open **Project Settings → API** and copy:
   - **Project URL** → `SUPABASE_URL`
   - **anon / publishable key** → `SUPABASE_ANON_KEY`
     Do not use the `service_role` key in the browser or app environment.
3. Apply the database migration [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql):
   - Paste it into the Supabase **SQL Editor** and run it, or
   - Use the Supabase CLI (`supabase db push`) after linking your project.
     This creates `items`, `photos`, `app_settings`, row-level security policies,
     grants, the private `item-photos` bucket, and per-user Storage policies.
4. In **Authentication → URL Configuration**, set:
   - **Site URL**: `https://<your-vercel-production-domain>`
   - **Redirect URLs**: `https://<your-vercel-production-domain>/auth/callback` and
     each preview domain `https://<your-preview-domain>/auth/callback`.
     Under **Authentication → Providers**, keep the **Email** provider enabled. Email
     confirmation links redirect through `/auth/callback`.
5. To find a user's Supabase UUID for `EBAY_SELLER_USER_IDS`, open
   **Authentication → Users**, select the user, and copy their **User UID**.

## 2. Vercel set

1. Create a [Vercel](https://vercel.com) account and connect your GitHub account.
2. **Add New → Project**, import the `FlipKit` GitHub repository, and keep the
   detected **Next.js** framework defaults.
3. In **Project Settings → Environment Variables**, add variables for **Production**,
   **Preview**, and **Development** as needed:
   - Required: `SUPABASE_URL`, `SUPABASE_ANON_KEY`.
   - Optional: `OPENROUTER_API_KEY`, and the live eBay variables (section 4).
   - Optional overrides: `AI_PROVIDER`, `LISTING_PROVIDER`, `OPENROUTER_MODEL`,
     `MARKETPLACE_PROVIDER`, `RESEARCH_PROVIDER`.
     Environment variable changes take effect on the next deployment — redeploy after
     editing them.
4. Deploy. Use **preview deployments** for testing before promoting changes to
   production; add each preview domain to Supabase Authentication redirect URLs.
5. **Vercel CLI automation (optional, not runtime config):** create a token under
   **Account Settings → Tokens**, and find **Organization ID** / **Project ID** under
   **Project Settings**. These are only needed if you deploy from the Vercel CLI; do
   not add them to the app's runtime environment variables.

## 3. AI set (required for live AI)

FlipKit routes AI analysis, listing drafts, and eBay refresh copy through the
configured server-side gateway.

1. Create an [OpenRouter](https://openrouter.ai) account, open **API Keys**, and
   create a key.
2. Add it as `OPENROUTER_API_KEY` in Vercel (Production; also Preview if live AI is
   wanted there). Production/default model: `openai/gpt-6-luna`; override with
   `OPENROUTER_MODEL` if needed.
3. `AI_PROVIDER` and `LISTING_PROVIDER` default to `auto`: production routes to
   OpenRouter. Non-production deployments route auto to OpenCode Console when
   `OPENCODE_API_KEY` is configured.
4. For preview/demo testing without a paid AI key, explicitly set
   `AI_PROVIDER=demo` and `LISTING_PROVIDER=demo`. Demo AI is deterministic and
   clearly labeled in the UI; no external model is called.

## 4. eBay set (optional; start with sandbox)

Live eBay seller features are optional. Without eBay credentials, leave the eBay
variables unset or explicitly set `MARKETPLACE_PROVIDER=demo` /
`RESEARCH_PROVIDER=demo` for labeled demo comps, demo eBay listings, and demo
publishing.

1. Join the [eBay Developers Program](https://developer.ebay.com) and create an
   application with a **sandbox** keyset.
2. Copy the keyset values:
   - **App ID (Client ID)** → `EBAY_CLIENT_ID`
   - **Cert ID (Client Secret)** → `EBAY_CLIENT_SECRET`
3. Create a sandbox seller OAuth **refresh token** with the Sell Inventory and
   Trading API scopes required by the listing-management and publishing flows. Use
   eBay's OAuth consent flow for your sandbox user, then exchange the authorization
   code at the token endpoint (using Basic auth with the client credentials) and
   store the returned refresh token in `EBAY_REFRESH_TOKEN`.
4. Create the seller's business policies (fulfillment, payment, and return) and a
   merchant location key in eBay Seller Hub / the Account API:
   - Fulfillment policy ID → `EBAY_FULFILLMENT_POLICY_ID`
   - Payment policy ID → `EBAY_PAYMENT_POLICY_ID`
   - Return policy ID → `EBAY_RETURN_POLICY_ID`
   - Merchant location key → `EBAY_MERCHANT_LOCATION_KEY`
   - Optional: a fulfillment policy that offers free shipping →
     `EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID`. This is required for drafts using
     `free_shipping`; unset free-shipping policies fail closed before any eBay call.
   - Marketplace ID defaults to `EBAY_US` via `EBAY_MARKETPLACE_ID`.
5. Add the Supabase user UUID(s) allowed to use this seller account as a
   comma/whitespace-separated list in `EBAY_SELLER_USER_IDS`. Live seller routes
   reject other authenticated users with 403 and fail closed if the allowlist is
   missing. Refresh token, policies, and location are deployment-wide, so only
   allowlist accounts that should control this seller.
6. Start with `EBAY_ENVIRONMENT=sandbox` and a low-risk item. Live adapters are
   exercised with mocked HTTP/XML tests in this repo and have not been verified
   against a real eBay account. For preview/demo testing without live eBay keys,
   set explicit `MARKETPLACE_PROVIDER=demo` and `RESEARCH_PROVIDER=demo`.
   `AI_PROVIDER=demo` / `LISTING_PROVIDER=demo` provide labeled demo AI as well.
