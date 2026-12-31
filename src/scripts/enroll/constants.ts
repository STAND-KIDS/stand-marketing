/**
 * Every string and config value the /enroll page uses, in one place.
 *
 * This file is JY's to edit at handoff — layout, copy and question wording are
 * his. What is NOT his to change without a registry pass on the app side: the
 * API contract (field names, request/response shapes), the location /
 * Santa Monica interest values, and the analytics event names. Those are a cross-repo contract; the app's
 * `src/lib/posthog/events.ts` and `src/lib/klaviyo/events.ts` are the authority.
 *
 * SQUARE BRACKETS mean "final wording pending". The real program name, dates
 * and address drop in here, in one edit, and nowhere else.
 */

/** Working name. Replace the bracketed value; do not scatter the literal. */
export const PROGRAM_NAME = "[Founders Program]";

/** Where the API lives. Env so localhost and previews are testable without a code edit. */
export const API_BASE = import.meta.env.PUBLIC_ENROLL_API_BASE || "https://app.standkids.com";

/** Hard ceiling per family, mirroring the server. */
export const MAX_KIDS = 4;

/**
 * The hard accept band, mirroring the server's MIN/MAX_ACCEPTED_AGE. Outside
 * it the server answers 400, so the client blocks first with the SAME bounds —
 * a mismatch here shows a parent an error the server would not have given (or
 * a 400 the client should have caught).
 */
export const MIN_AGE = 5;
export const MAX_AGE = 17;

/** The program's age band. Outside it shows a soft notice and never blocks. */
export const PROGRAM_MIN_AGE = 8;
export const PROGRAM_MAX_AGE = 13;

/** The five standard attribution keys forwarded to the API. */
export const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

export const COPY = {
  meta: {
    // Deliberately NOT interpolating PROGRAM_NAME: its bracketed working
    // value would land verbatim in search results and link previews.
    title: 'Enroll — Stand | In-person program for kids in LA',
    description:
      "Sign up for STAND Santa Monica. Tell us who's coming and where you live — it takes about a minute.",
  },

  open: {
    eyebrow: PROGRAM_NAME,
    /** Plain text, written into #enroll-headline-text by the island. */
    headline: "Build your own thing. Sign up for STAND Santa Monica.",
    lede: "Not in Los Angeles? New locations are coming soon. Tell us where you live and we'll let you know when STAND arrives.",
  },

  form: {
    emailLabel: "Your email",
    emailPlaceholder: "you@example.com",
    phoneLabel: "Your phone number (optional)",
    phonePlaceholder: "(310) 555-1234",
    kidLegend: "Child",
    kidNameLabel: "Child's name",
    kidNamePlaceholder: "Their first name",
    kidAgeLabel: "Age",
    kidAgePlaceholder: "10",
    addKid: "+ Add another child",
    locationLabel: "Where do you live?",
    cityStateLabel: "City and state",
    cityStatePlaceholder: "e.g. Austin, TX",
    interestLabel: "Are you interested in the Santa Monica sessions?",
    removeKid: "Remove",
    smsConsent:
      "Text me STAND updates and offers. Automated marketing texts, frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help. Consent isn't a condition of purchase.",
    termsLinkText: "Terms",
    termsHref: "https://www.standkids.com/terms",
    privacyPrefix: "By submitting this form, you agree to our ",
    privacyLinkText: "Privacy Policy",
    /**
     * Absolute on purpose. This repo has no `privacy.astro` — production serves
     * /privacy from elsewhere on the domain — so a relative href 404s in
     * `astro dev` and in previews while working fine live. Absolute makes the
     * link correct in every environment. Points at `www.` because that is what
     * production answers on; an apex visitor crosses to the subdomain, which is
     * acceptable for a policy page outside the signup flow.
     */
    privacyHref: "https://www.standkids.com/privacy",
    privacySuffix: ".",
    submit: "SUBMIT",
    submitting: "Sending...",
  },

  errors: {
    email: "Enter a valid email address.",
    phone: "That number doesn't look right — 10 digits, or start with + for non-US.",
    phoneNotTextable: "That number can't receive texts - please update it or untick the box.",
    phoneMissingForSms: "Add your phone number, or untick the text box.",
    kidName: "Please be sure to include their first name.",
    kidAge: "Be sure to include their age.",
    location: "Tell us where you live.",
    cityState: "Enter your city and state.",
    interest: "Tell us if you're interested in the Santa Monica sessions.",
    submit: "Something hiccuped on our end — your info is still here, try again.",
  },

  /** Shown, never blocking, when an age falls outside the program band. */
  ageNotice: `Our first cohort is built for ages ${PROGRAM_MIN_AGE}-${PROGRAM_MAX_AGE}. If your child is close, we'll do our best to make it work!`,

  /**
   * The location and interest answers. `value` is the API contract (see the
   * payload comment in island.ts); `label` is what the parent reads.
   */
  locations: [
    { value: "la_county", label: "Los Angeles County" },
    { value: "elsewhere", label: "Somewhere else" },
  ],
  interests: [
    { value: "enroll_now", label: "Yes, I want to enroll now." },
    { value: "not_yet", label: "Not yet, keep me posted." },
  ],

  /**
   * On success the page's persistent headline (#enroll-headline) becomes the
   * confirmation — chosen by the answers, see Ending in island.ts. Only
   * `la_enroll_now` carries a button.
   */
  endings: {
    elsewhere: {
      headline: "Thanks! We're not in your area yet but we'll email you when STAND comes to town.",
    },
    la_not_yet: {
      headline: "Thanks! We'll keep you posted on STAND.",
    },
    la_enroll_now: {
      headline: "Thanks! We're excited to see you at STAND.",
      button: "Enroll on Sawyer",
    },
  },
} as const;
