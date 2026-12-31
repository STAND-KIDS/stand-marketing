/**
 * The /enroll form island.
 *
 * Vanilla, framework-free, and loaded as a PROCESSED module script — this repo
 * has no `@astrojs/*` integration, so there are no `client:*` directives, and
 * `is:inline` / `define:vars` are both off the table because they skip Astro's
 * processing and would leave `import.meta.env.PUBLIC_ENROLL_API_BASE`
 * un-inlined (the form would then POST to the literal string "undefined").
 *
 * RENDERING RULE, NON-NEGOTIABLE: every user-entered string reaches the DOM via
 * `textContent`. `innerHTML` with user data is forbidden anywhere in this file.
 * Kid names are attacker-controlled strings rendered back on the success screen
 * of a public marketing domain, and they also flow into Klaviyo email
 * templates. There is no innerHTML assignment below; keep it that way.
 *
 * States: page1 -> submitting -> one of three ending screens (see Ending),
 * plus an error/retry state. No navigation — one URL throughout. Enrollment is
 * UNCAPPED (8/21): there is no waitlist mode and no availability check — the
 * server takes every valid signup.
 */

import { track, identifyFamily, currentDistinctId } from "./analytics";
import {
  API_BASE,
  COPY,
  MAX_AGE,
  MAX_KIDS,
  MIN_AGE,
  PROGRAM_MAX_AGE,
  PROGRAM_MIN_AGE,
  UTM_KEYS,
} from "./constants";

/** One validated kid, in the exact shape the API expects. */
interface KidPayload {
  name: string;
  age: number;
}

type Location = "la_county" | "elsewhere";
type Interest = "not_yet" | "enroll_now";

/** Which ending screen a successful submit lands on, derived from the answers. */
type Ending = "elsewhere" | "la_not_yet" | "la_enroll_now";

function endingFor(location: Location, interest: Interest | undefined): Ending {
  if (location === "elsewhere") return "elsewhere";
  return interest === "enroll_now" ? "la_enroll_now" : "la_not_yet";
}

const $ = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

let submitting = false;
let currentEnding: Ending | null = null;
let startedTracked = false;
let emailTracked = false;

/* ── validation, mirroring the server ─────────────────────────────────────
   The server is authoritative; this exists so a parent gets an answer without
   a round trip. Any rule that drifts from the server just means a 400 the
   parent could have been told about sooner. */

function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

/**
 * Normalizes to a leading `+` and digits, or null.
 *
 * A leading `+` takes the international branch UNCONDITIONALLY — the parent
 * already told us the country code. Stripping it first and then applying the
 * ten-digits-is-US rule turns "+0123456789" into "+10123456789", a real number
 * in the wrong country.
 */
function normalizePhone(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  if (trimmed.startsWith("+")) {
    const digits = trimmed.slice(1).replace(/\D+/g, "");
    if (digits.length < 7 || digits.length > 15) return null;
    return `+${digits}`;
  }

  let digits = trimmed.replace(/\D+/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length !== 10) return null;
  return `+1${digits}`;
}

/** The SMS helper's rule: `+`, a non-zero lead, 8-15 digits total. */
function isTextable(phone: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(phone);
}

/* ── small DOM helpers ───────────────────────────────────────────────────── */

/** Shows or clears a field error. `textContent` only. */
function setError(el: HTMLElement | null, message: string): void {
  if (!el) return;
  el.textContent = message;
  el.hidden = message.length === 0;
}

function clearErrorsWithin(scope: ParentNode): void {
  scope.querySelectorAll<HTMLElement>("[data-error]").forEach((el) => setError(el, ""));
}

/**
 * Writes the headline's sentence into its span. The h1 keeps a child span (not
 * bare text) so the dev preview and this island share one write path; never
 * assign innerHTML here — see the rendering rule in the file header.
 */
function setHeadlineText(text: string): void {
  const el = $<HTMLElement>("enroll-headline-text");
  if (el) el.textContent = text;
}

/* ── kid blocks ──────────────────────────────────────────────────────────── */

function kidBlocks(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-kid-block]"));
}

/** Renumbers legends and hides the remove control when only one kid remains. */
function syncKidChrome(): void {
  const blocks = kidBlocks();
  blocks.forEach((block, index) => {
    const heading = `${COPY.form.kidLegend} ${index + 1}`;
    const legend = block.querySelector<HTMLElement>("[data-kid-legend]");
    if (legend) legend.textContent = heading;
    // The fieldset carries its accessible name as aria-label rather than a
    // <legend> (which would have to be the fieldset's first child, and the
    // remove button shares that line). Set in lockstep with the visible
    // heading, or removing a middle kid renames the box on screen and leaves
    // the announced name pointing at the wrong child.
    block.setAttribute("aria-label", heading);
    const remove = block.querySelector<HTMLButtonElement>("[data-kid-remove]");
    if (remove) remove.hidden = blocks.length <= 1;
  });

  const addButton = $<HTMLButtonElement>("enroll-add-kid");
  if (addButton) addButton.disabled = blocks.length >= MAX_KIDS;
}

/** Wires one kid block's age notice and remove control. */
function wireKidBlock(block: HTMLElement): void {
  const ageInput = block.querySelector<HTMLInputElement>("[data-kid-age]");
  ageInput?.addEventListener("input", () => {
    markStarted();
    const notice = block.querySelector<HTMLElement>("[data-age-notice]");
    if (!notice) return;
    const age = Number(ageInput.value);
    // A soft notice, never a block: a 6-year-old sibling is a conversation, not
    // a rejection.
    const outOfBand =
      Number.isInteger(age) && age > 0 && (age < PROGRAM_MIN_AGE || age > PROGRAM_MAX_AGE);
    notice.hidden = !outOfBand;
  });

  block.querySelector<HTMLInputElement>("[data-kid-name]")?.addEventListener("input", markStarted);

  block.querySelector<HTMLButtonElement>("[data-kid-remove]")?.addEventListener("click", () => {
    if (kidBlocks().length <= 1) return;
    block.remove();
    syncKidChrome();
  });
}

function addKidBlock(): void {
  const template = $<HTMLTemplateElement>("enroll-kid-template");
  const container = $<HTMLElement>("enroll-kids");
  if (!template || !container || kidBlocks().length >= MAX_KIDS) return;

  const clone = template.content.firstElementChild?.cloneNode(true) as HTMLElement | undefined;
  if (!clone) return;
  container.appendChild(clone);
  wireKidBlock(clone);
  syncKidChrome();
  track("enroll_kid_added", { kids_count: kidBlocks().length });
  clone.querySelector<HTMLInputElement>("[data-kid-name]")?.focus();
}

/* ── funnel beats ────────────────────────────────────────────────────────── */

function markStarted(): void {
  if (startedTracked) return;
  startedTracked = true;
  track("enroll_form_started", {});
}

/* ── attribution ─────────────────────────────────────────────────────────── */

/** The five standard UTM keys off the current URL, or null when there are none. */
function readUtm(): Record<string, string> | null {
  const params = new URLSearchParams(window.location.search);
  const utm: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const value = params.get(key)?.trim();
    if (value) utm[key] = value.slice(0, 200);
  }
  return Object.keys(utm).length > 0 ? utm : null;
}

/* ── location + Santa Monica questions ───────────────────────────────────────
   Two single-select pill groups built on real radios. The answers gate each
   other: "Somewhere else" reveals the City and state field; "Los Angeles
   County" reveals the Santa Monica question. A hidden group is skipped by
   validation and left out of the payload, so it can never block submit. */

function checkedValue(name: string): string | null {
  return (
    document.querySelector<HTMLInputElement>(`#enroll-form input[name="${name}"]:checked`)?.value ??
    null
  );
}

/** Shows the follow-up that matches the location answer, hides the other. */
function syncLocationQuestions(): void {
  const location = checkedValue("location");
  const city = $<HTMLElement>("enroll-city-field");
  const interest = $<HTMLElement>("enroll-interest-group");
  if (city) city.hidden = location !== "elsewhere";
  if (interest) interest.hidden = location !== "la_county";
}

/* ── page 1 ──────────────────────────────────────────────────────────────── */

/** Collects and validates the form. Returns null and paints errors on failure. */
function collectPayload(): {
  email: string;
  phone?: string;
  kids: KidPayload[];
  smsOptIn: boolean;
  location: Location;
  cityState?: string;
  santaMonicaInterest?: Interest;
} | null {
  const form = $<HTMLFormElement>("enroll-form");
  if (!form) return null;
  clearErrorsWithin(form);

  let firstInvalid: HTMLElement | null = null;
  const fail = (errorEl: HTMLElement | null, field: HTMLElement | null, message: string) => {
    setError(errorEl, message);
    if (!firstInvalid) firstInvalid = field ?? errorEl;
  };

  const emailInput = $<HTMLInputElement>("enroll-email");
  const email = (emailInput?.value ?? "").trim().toLowerCase();
  if (!isValidEmail(email)) {
    fail($<HTMLElement>("enroll-email-error"), emailInput, COPY.errors.email);
  }

  const phoneInput = $<HTMLInputElement>("enroll-phone");
  const phone = normalizePhone(phoneInput?.value ?? "");
  const smsOptIn = $<HTMLInputElement>("enroll-sms")?.checked === true;
  // Phone is optional. It is only checked when the text box is ticked; without
  // the tick, a number that doesn't parse is left out rather than blocking.
  if (smsOptIn && !(phoneInput?.value ?? "").trim()) {
    fail($<HTMLElement>("enroll-phone-error"), phoneInput, COPY.errors.phoneMissingForSms);
  } else if (smsOptIn && phone === null) {
    fail($<HTMLElement>("enroll-phone-error"), phoneInput, COPY.errors.phone);
  } else if (smsOptIn && phone !== null && !isTextable(phone)) {
    // Refuse BEFORE submitting rather than storing consent for a number the SMS
    // provider would silently refuse to text.
    fail($<HTMLElement>("enroll-phone-error"), phoneInput, COPY.errors.phoneNotTextable);
  }

  const kids: KidPayload[] = [];
  for (const block of kidBlocks()) {
    const nameInput = block.querySelector<HTMLInputElement>("[data-kid-name]");
    const ageInput = block.querySelector<HTMLInputElement>("[data-kid-age]");
    const name = (nameInput?.value ?? "").trim();
    const age = Number(ageInput?.value);

    if (name.length === 0 || name.length > 64) {
      fail(block.querySelector<HTMLElement>("[data-error='name']"), nameInput, COPY.errors.kidName);
    }
    if (!Number.isInteger(age) || age < MIN_AGE || age > MAX_AGE) {
      fail(block.querySelector<HTMLElement>("[data-error='age']"), ageInput, COPY.errors.kidAge);
    }
    kids.push({ name, age });
  }

  // Only the follow-up that matches the location answer is validated; the
  // other group is hidden and must not block submit.
  const location = checkedValue("location") as Location | null;
  let cityState: string | undefined;
  let santaMonicaInterest: Interest | undefined;
  if (location === null) {
    fail(
      $<HTMLElement>("enroll-location-error"),
      document.querySelector<HTMLElement>("#enroll-form input[name='location']"),
      COPY.errors.location
    );
  } else if (location === "elsewhere") {
    const cityInput = $<HTMLInputElement>("enroll-city");
    cityState = (cityInput?.value ?? "").trim();
    if (cityState.length === 0 || cityState.length > 100) {
      fail($<HTMLElement>("enroll-city-error"), cityInput, COPY.errors.cityState);
    }
  } else {
    santaMonicaInterest = (checkedValue("interest") as Interest | null) ?? undefined;
    if (!santaMonicaInterest) {
      fail(
        $<HTMLElement>("enroll-interest-error"),
        document.querySelector<HTMLElement>("#enroll-form input[name='interest']"),
        COPY.errors.interest
      );
    }
  }

  if (firstInvalid) {
    (firstInvalid as HTMLElement).scrollIntoView({ behavior: "smooth", block: "center" });
    (firstInvalid as HTMLElement).focus?.();
    return null;
  }

  return {
    email,
    phone: phone ?? undefined,
    kids,
    smsOptIn,
    location: location as Location,
    cityState,
    santaMonicaInterest,
  };
}

/* ── step URLs ─────────────────────────────────────────────────────────────
   The flow is one document, so each step gets a history entry rather than a
   navigation: the back button behaves the way a parent expects mid-form.

   These URLs do NOT produce PostHog pageviews — posthog-js with
   `capture_pageview: true` never instruments pushState, and its history mode
   dedupes on pathname, which `?step=` does not change. Step drop-off is
   measured by the `enroll_step_completed` events, not by URL. Do not build a
   funnel on these URLs.

   `step` is deliberately NOT the DEV-only `preview` param in enroll.astro.
   They are independent and must not be merged. */

const STEP_PARAM = "step";
const STEP_DONE = "done";

/**
 * Rewrites the `step` query param, preserving every other param.
 *
 * Built from a fresh `URL` rather than by assigning `location.search`, and that
 * is load-bearing: the ad click's UTMs live in the query string and
 * `readUtm()` reads them off `location.search` at submit time, so a transition
 * that flattened the query would silently drop attribution on every signup
 * that arrived from a campaign.
 */
function writeStep(step: string | null, mode: "push" | "replace"): void {
  try {
    const url = new URL(window.location.href);
    if (step === null) url.searchParams.delete(STEP_PARAM);
    else url.searchParams.set(STEP_PARAM, step);
    const next = url.toString();
    if (mode === "replace") window.history.replaceState({ step }, "", next);
    else window.history.pushState({ step }, "", next);
  } catch {
    // History is not the product. Never let it break the flow.
  }
}

/**
 * The reverse of {@link showEnding}.
 *
 * Un-hiding page 1 is not enough. `showEnding` overwrites the persistent
 * headline, adds the choreography class, hides the lede and may reveal the
 * Sawyer button. Miss any one of those on the way back and the parent is
 * looking at the signup form under a confirmation headline.
 */
function showPage1(): void {
  const headline = $<HTMLElement>("enroll-headline");
  setHeadlineText(COPY.open.headline);
  if (headline) headline.classList.remove("is-confirmed");
  const lede = $<HTMLElement>("enroll-lede");
  if (lede) lede.hidden = false;

  const page1 = $<HTMLElement>("enroll-page1");
  const success = $<HTMLElement>("enroll-success");
  if (success) success.hidden = true;
  if (page1) page1.hidden = false;
}

/**
 * Maps the URL back onto the visible step.
 *
 * THE NO-ENDING BRANCH IS THE POINT. `currentEnding` is module state and does
 * not survive a page load, so a parent who reloads on `?step=done` or opens a
 * shared link has no answers to build an ending from. Rendering page 1 is the
 * only honest answer, and the URL is corrected in the same breath so the
 * address bar and the screen never disagree.
 */
function syncStepFromUrl(): void {
  const step = new URLSearchParams(window.location.search).get(STEP_PARAM);
  if (currentEnding && step === STEP_DONE) {
    showEnding(currentEnding);
    return;
  }
  showPage1();
  if (step !== null) writeStep(null, "replace");
}

/**
 * Renders one of the three ending screens. The persistent h1 carries the
 * confirmation and takes focus so screen readers announce it; only
 * `la_enroll_now` shows the Sawyer button (a plain same-tab link whose href is
 * server-rendered from SAWYER_ENROLL_URL in enroll.astro).
 */
function showEnding(ending: Ending): void {
  const copy = COPY.endings[ending];
  const headline = $<HTMLElement>("enroll-headline");
  setHeadlineText(copy.headline);
  if (headline) {
    // Triggers the success choreography (headline pops, button follows).
    headline.classList.add("is-confirmed");
  }
  const lede = $<HTMLElement>("enroll-lede");
  if (lede) lede.hidden = true;
  const sawyer = $<HTMLElement>("enroll-sawyer");
  if (sawyer) sawyer.hidden = ending !== "la_enroll_now";

  const page1 = $<HTMLElement>("enroll-page1");
  const success = $<HTMLElement>("enroll-success");
  if (page1) page1.hidden = true;
  if (success) success.hidden = ending !== "la_enroll_now";
  headline?.focus();
}

async function submitPage1(): Promise<void> {
  if (submitting) return;
  const payload = collectPayload();
  if (!payload) return;

  const submitButton = $<HTMLButtonElement>("enroll-submit");
  const formError = $<HTMLElement>("enroll-form-error");
  submitting = true;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = COPY.form.submitting;
  }
  setError(formError, "");
  track("enroll_cta_clicked", { cta_location: "page1_submit" });

  try {
    const res = await fetch(`${API_BASE}/api/enroll/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // PAYLOAD CONTRACT, CHANGED for Santa Monica. Compared with the old
      // shape: each kid is { name, age } (no `days`), and three fields are new:
      //   location:            "la_county" | "elsewhere"           (always)
      //   cityState:           string                  (only when elsewhere)
      //   santaMonicaInterest: "not_yet" | "enroll_now" (only when la_county)
      // THE SERVER (app.standkids.com, not in this repo) MUST accept these and
      // MUST stop requiring `days`, or every submit 400s. `phone` is optional and
      // omitted when blank, so the server must accept a sign-up without it. The follow-up email
      // (Sawyer link for enroll_now) and the future-locations list (elsewhere)
      // are server / Klaviyo work; this page only sends the answers.
      // `undefined` keys vanish in JSON.stringify, which is what omits them.
      body: JSON.stringify({
        ...payload,
        utm: readUtm(),
        posthogDistinctId: currentDistinctId(),
      }),
    });
    // The API still sends a `waitlisted` key, pinned false since the waitlist
    // retired (8/21); it is deliberately ignored here.
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      id?: string;
      error?: string;
    };

    if (!res.ok || !data.ok || !data.id) {
      // A 400 carries copy written for the parent; anything else gets the
      // generic retry line. Every field they typed is still on screen.
      setError(formError, res.status === 400 && data.error ? data.error : COPY.errors.submit);
      return;
    }

    const ending = endingFor(payload.location, payload.santaMonicaInterest);
    currentEnding = ending;
    identifyFamily(data.id, payload.email);
    track("enroll_step_completed", { step: 1 });
    track("enroll_ending_shown", { ending });
    showEnding(ending);
    writeStep(STEP_DONE, "push");
  } catch {
    setError(formError, COPY.errors.submit);
  } finally {
    submitting = false;
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = COPY.form.submit;
    }
  }
}

/* ── boot ────────────────────────────────────────────────────────────────── */

function init(): void {
  const root = $<HTMLElement>("enroll-root");
  if (!root) return;

  kidBlocks().forEach(wireKidBlock);
  syncKidChrome();

  $<HTMLButtonElement>("enroll-add-kid")?.addEventListener("click", addKidBlock);

  // The PRD pins `enroll_form_started` to FIRST FOCUS, once per load. Binding
  // it only to `input`/`change` missed the parent who taps into a field and
  // leaves without typing — which is exactly the drop-off this beat is meant
  // to measure. `focusin` bubbles, so one listener covers every control; the
  // per-field listeners below stay as a floor for any control that gets a
  // value without ever taking focus.
  //
  // TARGET-FILTERED, and it must stay that way. The consent block's
  // privacy-policy anchor sits INSIDE this form, and clicking a link focuses
  // it in Chromium and Firefox — so a bare listener counts the parent who
  // reads the privacy policy and bounces as having started the form. That is
  // the one cohort this beat most needs to keep separate: it inflates
  // landed -> started and deflates started -> submitted, which is backwards
  // from the drop-off read the PRD buys it for. SUBMIT is deliberately IN the
  // list — focusing it is a real interaction, and counting it repairs a funnel
  // that could otherwise emit `enroll_cta_clicked` with no preceding start.
  // Every focusable inside #enroll-form EXCEPT the privacy anchor. Keep it that
  // way: the exclusion list is meant to be exactly one element, so a control
  // added later is a deliberate decision rather than a silent omission.
  const STARTED_CONTROLS =
    "input, select, textarea, [data-kid-remove], #enroll-add-kid, #enroll-submit";
  $<HTMLFormElement>("enroll-form")?.addEventListener("focusin", (event) => {
    if ((event.target as HTMLElement | null)?.closest?.(STARTED_CONTROLS)) markStarted();
  });

  const emailInput = $<HTMLInputElement>("enroll-email");
  emailInput?.addEventListener("input", markStarted);
  emailInput?.addEventListener("blur", () => {
    if (emailTracked || !isValidEmail(emailInput.value)) return;
    emailTracked = true;
    track("enroll_email_entered", {});
  });
  $<HTMLInputElement>("enroll-phone")?.addEventListener("input", markStarted);
  $<HTMLInputElement>("enroll-sms")?.addEventListener("change", markStarted);

  document
    .querySelectorAll<HTMLInputElement>("#enroll-form input[name='location']")
    .forEach((radio) =>
      radio.addEventListener("change", () => {
        markStarted();
        syncLocationQuestions();
        setError($<HTMLElement>("enroll-location-error"), "");
      })
    );
  document
    .querySelectorAll<HTMLInputElement>("#enroll-form input[name='interest']")
    .forEach((radio) =>
      radio.addEventListener("change", () => setError($<HTMLElement>("enroll-interest-error"), ""))
    );
  syncLocationQuestions();

  $<HTMLFormElement>("enroll-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitPage1();
  });

  // A reload, a bookmark or a shared link can arrive carrying ?step= from a
  // previous visit. A fresh document has no resume token, so correct both the
  // DOM and the URL rather than rendering a form that cannot submit.
  if (new URLSearchParams(window.location.search).has(STEP_PARAM)) {
    showPage1();
    writeStep(null, "replace");
  }
  window.addEventListener("popstate", syncStepFromUrl);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
