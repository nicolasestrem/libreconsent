# 01 — Project Context

Research snapshot 2026-07-26. Refreshed 2026-12-31 for TCF v2.4, 2026/2027 fees, and EU Digital Omnibus watch status. Sources listed in §6. Anything marked *(verify at build time)* must be re-checked against live docs during implementation.

## 1. Market context: CMP certification economics

The commercial CMP market is shaped by one requirement: publishers serving **Google ads (AdSense/Ad Manager/AdMob) to users in the EEA, UK, or Switzerland** must use a **Google-certified CMP integrated with IAB TCF** (EEA/UK since 2024-01-16; CH since 2024-07-31). Certification economics:

- IAB Europe TCF CMP registration: **€1,575/year (2026)**, annual renewal. From **2027-01-01**: **€1,575/yr** private CMP, **€2,075/yr** commercial CMP, **€750/yr** "own purposes based on a CMP service", plus **€200** per additional technical environment *(secondary corroboration of IAB Europe's 2026-12-03 comms PDF; verify directly against the official PDF before external publication)*.
- Google certification on top: intake process + **mandatory recertification every 12 months**.
- **TCF v2.3** (released 2025-06-19) enforced by Google since **2026-02-28**: TC strings without the `disclosedVendors` segment are invalid → ads degrade to Limited Ads (50%+ revenue impact typical).
- **TCF v2.4** (published **2026-07-23**, TCF Policies v5.0.b): Google Privacy & messaging documentation (`support.google.com/admanager/answer/10076805`) reflects v2.4, while `admanager/answer/14117049` still links v2.3 mid-transition.
- The TC string embeds a **CMP ID validated against the paid registry** — it cannot be self-issued or spoofed.
- IAB holds the CMP-ID owner responsible for every deployment's behavior → structurally incompatible with freely forkable open source, which is why no open-source CMP holds certification.

## 2. Certified consent on AdSense domains, at zero cost

Google ships its **own free, certified CMP** inside AdSense/Ad Manager/AdMob: **Privacy & messaging** (European regulations messages). Verified: TCF v2.4-ready (rolling out across Ad Manager, AdMob, and AdSense per `answer/10076805`), free, geo-targetable to EEA/UK/CH, and able to drive **Consent Mode** signals including `analytics_storage` when enabled in message settings. On EEA-audience AdSense domains it can be the **single** banner covering both ads and GA4.

## 3. Regulatory footing

- **GDPR + ePrivacy apply to visitors from any EEA country**, so the baseline below is EEA-wide. Member-state regulators (e.g., France's CNIL) publish stricter guidance; those extras are treated as good practice, not requirements. Google's certified-CMP rule is contractual and regulator-independent.
- **EU Digital Omnibus (watch, not enacted law as of 2026-12-31):** The November 2025 proposal (Council position 2026-10-21) keeps ePrivacy Art. 5(3), drops the proposed Art. 88b browser-signal mandate, and contemplates narrow consent-free purposes, 1-click reject, and a 4-month re-ask wait. It still awaits European Parliament action, trilogue, and a 24-month transposition period, so current GDPR/ePrivacy obligations remain unchanged (see `07_KNOWN_GAPS.md` KG-16).
- EU baseline for libreconsent: prior blocking, granular categories, equal-prominence Reject-all, easy withdrawal, consent records, expiry ≤ ~13 months, no dark patterns.
- US baseline: opt-out model, **GPC signal**, "Do Not Sell/Share" link; Google-side restricted data processing *(verify at build time)*.

## 4. Per-domain strategy (the core architectural insight)

| Domain type | Ad consent | Analytics/tags consent | libreconsent role | Cost |
|---|---|---|---|---|
| AdSense + EEA/UK/CH audience | Google Privacy & messaging (certified, free) | Same Google banner (Consent Mode option on) | **bridge** (read-only, same JS API) | €0 |
| AdSense, non-EU audience | None required | libreconsent | **full** + US module | €0 |
| No ads | — | libreconsent | **full** | €0 |

Rules: one banner per domain, never two. Geo-splitting on mixed domains is done by Google's message geo-targeting, not rebuilt. Non-Google tags (e.g., Meta Pixel) on EEA ad domains are NOT covered by Google's banner — currently flagged as a known gap (07_KNOWN_GAPS KG-5).

## 5. Prior art

- **orestbida/cookieconsent** (MIT) — closest existing project; its maintainer's TCF discussion is the reference explanation of FOSS-vs-TCF.
- **Klaro** (BSD) — config-driven service toggles.
- **tarteaucitron.js** (MIT) — the broadest catalog of per-service blocking recipes; a useful reference for the range of embeds BLK-3 has to cover.
- **c15t** — headless/React-first consent infra.

Differentiators justifying a fresh build: consent-mode-first design, US-states module, and bridge mode giving one API across a mixed portfolio.

## 6. Sources

- Google consent requirements (publishers): https://support.google.com/adsense/answer/13554116
- Google CMP certification: https://support.google.com/admanager/answer/13554020
- About Privacy & messaging: https://support.google.com/admanager/answer/10075997
- European regulations messages (TCF v2.4): https://support.google.com/admanager/answer/10076805
- Ad Manager US-states / GPP guidance (still links TCF v2.3 mid-transition): https://support.google.com/admanager/answer/14117049
- IAB Europe TCF for CMPs: https://iabeurope.eu/tcf-for-cmps/
- Joining the TCF / fee structure (check official 2026-12-03 PDF directly before external publication): https://iabeurope.eu/join-the-tcf/
- CMP fee reporting: https://www.adexchanger.com/online-advertising/iab-europe-raises-cmp-fee-and-readies-consent-framework-for-an-update/
- FOSS-vs-TCF discussion: https://github.com/orestbida/cookieconsent/discussions/523
- Consent Mode reference: https://developers.google.com/tag-platform/security/guides/consent
