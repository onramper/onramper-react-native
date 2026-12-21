# @onramper/onramper-react-native

React Native wrapper for the Onramper iOS SDK.

> **iOS only.** Constructing an `OnramperClient` on a non-iOS platform throws immediately with a clear "iOS-only in this release" error. A native Android SDK is not part of this release, and no Android native code is shipped.

## Install

```bash
npm install @onramper/onramper-react-native react-native-nitro-modules
cd ios && pod install
```

Requires React Native 0.79+, `react-native-nitro-modules` 0.35+, the **New Architecture**, CocoaPods 1.10+, **Xcode 26+**, and an iOS **16.0+** deployment target. Works in **bare React Native (no Expo required)** and **Expo** apps — not Expo Go, since the package includes native code.

The iOS SDK isn't inside the npm package. `pod install` adds the public [`onramper-ios`](https://github.com/onramper/onramper-ios) Swift package to the pod, pinned to the commit of the iOS SDK release this package version embeds (see the [Compatibility matrix](#compatibility-matrix)) through React Native's `spm_dependency` helper, and Xcode downloads it on the first build, like in a native app. It also adds an **"[onramper-react-native] Embed OnramperSDK"** build phase to your app target, which copies `OnramperSDK.framework` into the app.

**Expo apps** — add the bundled config plugin to `app.json`, then prebuild:

```json
{ "expo": { "plugins": ["@onramper/onramper-react-native"] } }
```

With the [Stripe checkout](#stripe-checkout-experimental): `"plugins": [["@onramper/onramper-react-native", { "providers": ["stripe"] }]]`.

The plugin applies the required iOS build flag (it does not change your deployment target). Set your app's deployment target to **16.4+** — Expo SDK 56's own minimum (bare RN only needs 16.0). For bare-RN Podfile setup (Xcode 16+/26) and full details, see the [integration guide](docs/GETTING_STARTED.md).

## Quick start

```ts
import { OnramperClient } from '@onramper/onramper-react-native';

const client = new OnramperClient({
  apiKey: 'pk_live_...',
  clientId: '01K...',
  environment: 'production',
  // Fully async — fetch fresh credentials when the SDK asks.
  onSessionExpired: async () => {
    const r = await fetch('/api/onramper-session', { method: 'POST' });
    return r.json();
  },
});

await client.initialize({ sessionId, sessionToken });

const { button, quote } = await client.getCheckoutRequirements({
  source: 'usd',
  destination: 'eth',
  amount: 100,
  type: 'buy',
  paymentMethod: 'creditcard',
  wallet: { network: 'ethereum', address: '0x...' },
});

return (
  <View>
    <Text>Rate: {quote.rate}</Text>
    {button}
  </View>
);
```

The button renders natively and presents login + payment sheets internally. ToS is rendered inside the button view, and the button sizes its own height to fit it — don't give its container a fixed height.

Already know the user? Pass a third `prefill` argument (`email`, `firstName`, `lastName`, `phoneNumber` — all optional) to have the OnramperID screens arrive pre-populated. It's best-effort and never blocks sign-in. See [prefilling known user values](docs/GETTING_STARTED.md#prefilling-known-user-values) — note the caveat on `email` before supplying it.

## Checkout events

The SwiftUI `OnramperCheckoutButton` does not expose external callback hooks; checkout outcomes flow via the module-level event stream:

```ts
import { OnramperError } from '@onramper/onramper-react-native';

const onFinalized = client.addEventListener('checkoutFinalized', ({ response }) => {
  // Durable transaction identifier: store this for support/reconciliation.
  persistTransactionId(response.onramperTransactionId);
});

const unsub = client.addEventListener('completed', (e) => {
  console.log('done:', e.checkoutId);
});

const onFailed = client.addEventListener('failed', (e) => {
  const failure = OnramperError.from(e.error);
  showError(failure.userMessage, failure.supportCode);
});
```

`checkoutStarted.intentId` and `completed.checkoutId` identify an attempt, while
`onramperTransactionId` identifies the transaction and is available before payment rendering.
`client.currentTransactionId` mirrors the same value; `reset()` clears it.

`paymentPending` means accepted but awaiting settlement. Show processing and track
`currentTransactionId`; do not treat it as completion or automatically restart payment.
When MoonPay has no payment disclosures to show, Buy goes straight to the native
Apple Pay sheet; the payment sheet stays invisible until it is needed, and your
screen can't present its own modal meanwhile.
The native button also handles MoonPay onboarding and 3-D Secure. Observe
`customerOnboardingRequired`, `challengeStarted`, and `challengeCompleted` for progress.
These events do not establish payment success. All flows still require backend webhooks.

## Error handling

All native errors arrive as `OnramperError` with a typed `code`:

```ts
import { OnramperError } from '@onramper/onramper-react-native';

try {
  await client.initialize({ sessionId, sessionToken });
} catch (e) {
  if (e instanceof OnramperError) {
    switch (e.code) {
      case 'deviceBlocked':
      case 'amountOutOfRange':
      // ...
    }
  }
}
```

Use `error.userMessage` for customer copy and `error.supportCode` for support.
`paymentFailed` confirms payment failure; `providerFailed` does not confirm the
payment outcome. The same fields survive native Promise rejections and failed events.
Full code list in `src/errors.ts`.

## Client lifecycle

Each client keeps only its latest unmounted checkout button. A new
`getCheckoutRequirements()` call, `reset()`, or `signOut()` invalidates older
preparations; an in-flight request that becomes obsolete rejects with
`intentInvalidated`. When replacing a quote, remove the previous button and
ignore that obsolete request's rejection while waiting for the current request.
Do not treat it as a payment failure. Other clients are unaffected.

Call `destroy()` when disposing of a client and unmount its checkout button.
Repeated destruction is safe. Further operations reject with `clientDestroyed`;
new listener subscriptions throw the same typed error. Pending results and late
callbacks cannot update the destroyed JS client. Create a new `OnramperClient`
to start again; calling `initialize()` on a destroyed instance does not revive it.

These rules release local prepared views; they do not cancel an already submitted
payment or guarantee cancellation of a request already sent to the backend.

When your app's signed-in user changes, call `signOut()`, then `destroy()` the
client and create and initialize a new `OnramperClient` with a session minted for
the new user. Without `signOut()`, an existing OnramperID login on the device wins
and the next checkout reuses the previous user's account.

`reset()` keeps the OnramperID login and, in the [Stripe checkout](#stripe-checkout-experimental),
the user's Link sign-in for this app session; `signOut()` also logs the user out of Link.

## Trusted partner login

If your backend has already verified the user's email, add `user: { email }` to
its signed `client-sessions` request. On Buy, the user is signed in to OnramperID
without the email OTP — with no login UI at all, or only the "additional info"
form when profile fields are missing. No JavaScript changes are needed; it is
enabled per integration by Onramper and falls back to the normal OTP sign-in on
any failure. Available with RN package 1.4.0 or newer. See
[Backend session endpoint](docs/BACKEND_SESSION_ENDPOINT.md#trusted-partner-login).

## Stripe checkout (experimental)

iOS only: **USD to USDC on Solana, Ethereum or Base, paid with Apple Pay, for customers in the US outside New York, up to 100 USD per purchase before fees.** Available from package 1.5.0; from 1.6.0 it is an opt-in provider, so apps that don't enable it don't build Stripe's iOS SDK. It is off until your app turns it on.

### Enable it

Everything below is needed; a missing step either fails the build, rejects `enableStripeCheckout`, or quietly runs the regular checkout instead.

**0. Set-up by Onramper and Stripe** (talk to your Onramper contact first):
- a `stripe` key on your Onramper partner account;
- Stripe's onboarding of your app: trusted app and app attestation (your bundle ID and Apple Team ID), and an Apple Pay merchant ID with an Apple Pay certificate from Onramper's Stripe account.

**1. Build the provider in.** It tells the podspec to link onramper-ios's `OnramperStripe` product (and with it Stripe's iOS SDK, exactly 26.15.1) and to compile the Stripe bridge.

- **Bare React Native:** at the top of `ios/Podfile`, **before `use_native_modules!`** (the podspec reads it when it's evaluated), then `cd ios && pod install`:
  ```ruby
  $OnramperProviders = ['stripe']
  ```
  To switch it per build (as the example app does), read it from the environment: `$OnramperProviders = ENV.fetch('ONRAMPER_PROVIDERS', 'stripe').split(',')`, and `ONRAMPER_PROVIDERS= pod install` builds without Stripe.
- **Expo:** pass the `providers` option to the config plugin in `app.json`, then `npx expo prebuild` (the plugin writes the `$OnramperProviders` line into the generated Podfile, and removes it again when you drop the option):
  ```json
  { "expo": { "plugins": [["@onramper/onramper-react-native", { "providers": ["stripe"] }]] } }
  ```

Run `pod install` (or prebuild) again whenever you change it. Without the provider, `enableStripeCheckout` and `setStripeLinkSignInOverride` reject with `configurationError` ("the Stripe checkout isn't installed …").

**2. Capabilities.** In Xcode → your target → **Signing & Capabilities**, add **Apple Pay** with the merchant ID from step 0, and **App Attest**. The entitlements file then contains:

```xml
<key>com.apple.developer.in-app-payments</key>
<array>
  <string>merchant.com.yourcompany.app</string>
</array>
<key>com.apple.developer.devicecheck.appattest-environment</key>
<string>production</string>
```

Expo: the same keys under `ios.entitlements` in `app.json`. Stripe requires app attestation, so the Stripe checkout needs a physical iPhone; it doesn't run in the Simulator.

**3. Turn it on** once, before the first checkout (for example right after creating the client). Process-wide; calling it again is harmless:

```ts
await client.enableStripeCheckout({
  merchantIdentifier: 'merchant.com.yourcompany.app', // the merchant ID from step 2
  merchantName: 'Your App', // optional; Apple Pay shows "Your App (through Stripe)"
});
```

Without this call, a request for `['stripe']` runs the regular checkout.

**4. Request it** with `onlyOnramps: ['stripe']` (exactly that list):

```ts
const { button, quote } = await client.getCheckoutRequirements({
  source: 'usd',
  destination: 'usdc_solana', // or usdc_ethereum, usdc_base
  amount: 25,                 // USD before fees, at most 100, at most 2 decimals
  type: 'buy',
  country: 'us',              // optional, derived from the request IP if omitted
  subdivision: 'us-ca',       // optional; New York is not supported
  paymentMethod: 'applepay',
  wallet: { network: 'solana', address: userWalletAddress },
  onlyOnramps: ['stripe'],
});
```

The wallet network must match the destination network. Inputs this checkout can't handle reject with an `OnramperError` (`invalidRequest` or `amountOutOfRange`) before anything is sent.

### How it behaves

- **The total.** `amount` and `quote.rate` exclude fees; `quote.payout` is the USDC the user receives, and the total Apple Pay will charge is `quote.providerContext?.sourceTotalAmount` (a string such as `"25.83"`).
- **What the user sees.** After Buy, OnramperID sign-in as usual, then Stripe's steps. Link is Stripe's checkout account:
  - a **returning Link user** signs in to Link first (often with Link's one-time code), then the Apple Pay sheet opens on its own; a checkout Stripe stops (for example for identity checks or region) ends before Face ID;
  - a **new Link user** gets the Apple Pay sheet first, then creates a Link account and may be asked to verify their identity (creating the account needs the Wallet name and phone);
  - **later purchases in the same app session** reuse the Link sign-in, so Apple Pay opens with no Link screen. It is kept in memory only: after an app relaunch the next purchase signs in to Link again. `reset()` keeps it; `signOut()` logs the user out of Link.

  The checkout sheet stays invisible until a step needs it; meanwhile your screen can't present its own modal.
- **Link sign-in order.** Link first for returning users is the default; Onramper can switch your partner account to Apple Pay first for everyone. Demo and QA builds can override it for the next checkouts; production apps don't call this:
  ```ts
  await client.setStripeLinkSignInOverride('after_payment'); // or 'before_payment'; null follows Onramper's setting
  ```
- **Outcome.** Same states and events as other providers, except that a Stripe checkout reports `paymentPending` once paid and then `completed` when the USDC is delivered. For Stripe, `paymentPending` is not final. A card the issuer declines fails with `paymentFailed` and the `userMessage` "Your card was declined. No payment was made. Try again with another card."
- **Backend.** The Link sign-in order, the sign-in reuse and the declined-card message need Onramper's backend support; until it is deployed, the checkout opens Apple Pay first, asks for Link on every purchase, and a declined card leaves the checkout waiting for up to 10 minutes.

**Stripe's iOS SDK.** With the Stripe provider, the pod also links onramper-ios's `OnramperStripe` product, which depends on Stripe's iOS SDK 26.15.1 (exact; the crypto onramp is a private-preview API). Without it, no Stripe code is built. Next to `@stripe/stripe-react-native` (0.84+, which also resolves Stripe's SDK through Swift Package Manager):

| Your app | Works |
| -- | -- |
| Our Stripe checkout off, plus `@stripe/stripe-react-native` | Yes |
| Our Stripe checkout on, no other Stripe library | Yes |
| Our Stripe checkout on, plus `@stripe/stripe-react-native` | Builds, but Stripe's UI module is loaded twice (`Class ... is implemented in both` at launch). Not supported yet; talk to your Onramper contact |

In every row both must pin the same Stripe version (26.15.1 in `@stripe/stripe-react-native` 0.84): Swift Package Manager allows one version of a package per app, and it resolves our pin even when the Stripe provider is off. `@stripe/stripe-react-native` also requires `use_frameworks! :linkage => :dynamic`.

## Diagnostic logs

Pass `logLevel: 'info'` (or `'debug'`) and `logHandler: record => yourStore.append(record)`
to receive structured `OnramperLogRecord`s in JavaScript. Native Console output is
preserved. Logging defaults to off; storage and export are owned by your app.
The bare demo records by default: Settings → Diagnostic logs lists daily files
with previews, individual sharing, and confirmed deletion.
See [debugging](docs/DEBUGGING.md) for the record shape and retention guidance.

For migration details, including new enum cases and one-time OnramperID sign-in,
see [1.3.0 release notes](CHANGELOG.md#130).

## Runtime SDK version

Read `OnramperClient.sdkVersion` to identify the native iOS SDK loaded by the app:

```ts
import { OnramperClient } from '@onramper/onramper-react-native';

const sdkVersion = OnramperClient.sdkVersion; // e.g. "1.3.1"
```

This is a synchronous, read-only property. It needs no client instance, API key,
SDK session, or initialization. Use it in diagnostics and support screens;
read the RN package version separately from its `package.json`. The two share
major.minor but not always the patch: RN 1.6.2, for example, would embed iOS SDK 1.6.1.

Available on iOS with RN package 1.3.1 or newer. Run `pod install` and rebuild the
native app after upgrading; a JavaScript-only update cannot add the native getter.

## Versioning

`@onramper/onramper-react-native@X.Y.Z` embeds an `OnramperSDK` (iOS) release with the same major.minor, resolved from `onramper-ios` through Swift Package Manager. The patch number is the package's own: a fix in this package alone ships as the next patch, so `1.6.2` may embed `OnramperSDK@1.6.1`, and a normal `^1.6.1` range picks it up. Each [CHANGELOG](CHANGELOG.md) entry and the table below name the iOS SDK each version embeds; at runtime, `OnramperClient.sdkVersion` does.

Release candidates (`X.Y.Z-rc.N`) are published under the `next` tag for early testing. A version range never picks them up; install one by its exact version.

Handle unknown values in `switch` statements over our string unions (`OnramperErrorCode`, event and state kinds): a minor release can add a case. The CHANGELOG lists new cases.

### Compatibility matrix

Newest first. 1.2.2-1 is the last release of the old scheme, where a package-only fix was a prerelease of the iOS SDK's version.

<!-- compatibility-matrix:start -->
| Wrapper version | Core SDK version | iOS minimum | Headless API | Stripe iOS SDK |
| -- | -- | -- | -- | -- |
| 1.6.1 | 1.6.1 | 16.0 | v1, v2 (Stripe) | 26.15.1 |
| 1.6.0 | 1.6.0 | 16.0 | v1, v2 (Stripe) | 26.15.1 |
| 1.5.0 | 1.5.0 | 16.0 | v1, v2 (Stripe) | 26.15.1 |
| 1.4.1 | 1.4.1 | 16.0 | v1 | — |
| 1.4.0 | 1.4.0 | 16.0 | v1 | — |
| 1.3.1 | 1.3.1 | 16.0 | v1 | — |
| 1.3.0 | 1.3.0 | 16.0 | v1 | — |
| 1.2.2-1 | 1.2.2 | 16.0 | v1 | — |
| 1.2.2 | 1.2.2 | 16.0 | v1 | — |
| 1.2.1 | 1.2.1 | 16.0 | v1 | — |
| 1.2.0 | 1.2.0 | 16.0 | v1 | — |
| 1.1.1 | 1.1.1 | 16.0 | v1 | — |
| 1.1.0 | 1.1.0 | 16.0 | v1 | — |
| 1.0.1 | 1.0.1 | 16.0 | v1 | — |
<!-- compatibility-matrix:end -->

*Core SDK version*: the `OnramperSDK` (iOS) release inside. *iOS minimum*: the deployment target the pod requires (Expo apps need 16.4, Expo SDK 56's own minimum). *Headless API*: the Onramper Headless API majors the iOS SDK calls (`/headless/v1`; the Stripe checkout also uses `/headless/v2`). *Stripe iOS SDK*: the exact Stripe version pinned for the [Stripe checkout](#stripe-checkout-experimental); with 1.6.0 and newer, Swift Package Manager resolves it even when the Stripe provider is off.

## Privacy manifest

`OnramperSDK.framework` (from `onramper-ios`) already ships its own `PrivacyInfo.xcprivacy`. Don't add a duplicate.

## Known limitations

- Native checkout outcomes are observed via the module-level event stream (`client.addEventListener(...)`); the native checkout button exposes no per-instance callbacks.

## Troubleshooting

- **`pod install` fails with "needs React Native's spm_dependency helper"** — your Podfile must `require` React Native's `react_native_pods` script and call `react_native_post_install(installer, ...)` in `post_install`, as the React Native and Expo templates do. That helper adds the `onramper-ios` Swift package to the pod.
- **App crashes at launch with `dyld: Library not loaded: @rpath/OnramperSDK.framework`**, or the build fails with "OnramperSDK.framework not found in build products" — the "[onramper-react-native] Embed OnramperSDK" build phase is missing or ran before the package was built. Check that `post_install` calls `react_native_post_install`, then run `pod install` again; it re-adds the phase.
- **Build fails resolving or downloading `onramper-ios`** — Xcode fetches `https://github.com/onramper/onramper-ios` (and, with the Stripe provider, `stripe-ios-spm`) during package resolution. Offline CI or a proxy must allow GitHub; with `xcodebuild`, `-clonedSourcePackagesDirPath` lets CI cache the checkouts.
- **`warning: Conflicting parseable interfaces for Swift Module OnramperSDK`** (Release builds, Stripe provider on) — harmless. Xcode unpacks the same `OnramperSDK.xcframework` into two build folders and the debug-symbol step notices both; the copies are identical.
- **Removed the package, and the build warns about the "Embed OnramperSDK" phase** — delete that build phase from your app target.
- **`[SPM] WARNING!!! ... with static linking, this might cause linker errors`** during `pod install` — React Native prints this for any pod with Swift package dependencies. We build and test with both static (the default) and dynamic frameworks; you can ignore it unless your app build reports linker errors.
- **Bare RN build fails with `module map file ... not found` (Xcode 16+/26)** — disable explicit Swift modules in your `Podfile` `post_install` (`SWIFT_ENABLE_EXPLICIT_MODULES = NO`). Expo apps get this automatically via the config plugin. See the [integration guide](docs/GETTING_STARTED.md).
- **Stripe checkout fails with `providerFailed` "Checkout could not continue"** — usually Stripe refusing the app. With `logLevel: 'debug'`, the `step.failed` log record carries Stripe's `providerCode`: `app_attestation_unavailable`, or `parameter_missing` "Missing required param: app_id" on Link calls, means Stripe couldn't verify the app. Check that Stripe registered your bundle ID and Apple Team ID for app attestation, on the same Stripe account (live or test) as your partner's `stripe` key, and that the app's App Attest environment is `production`. With `development`, Stripe rejects the attestation even for a registered app.
- **Build fails with `no such module '_WebKit_SwiftUI'`** (or, with the Stripe provider, `no member 'allowsNumberPadPopover'` in StripeUICore) — you're building with Xcode 16 or older. The iOS SDK and Stripe's iOS SDK need Xcode 26.
- **App Attest errors in simulator** — expected. App Attest only works on real devices. The SDK surfaces this as `attestationFailed`.
- **Buttons appear but sheets don't open** — the host RN screen must be inside a normal `UIViewController` (the default). Modal-presented screens may need extra care; report an issue with a repro.
