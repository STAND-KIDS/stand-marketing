/**
 * Website signups go straight to Mailchimp (audience "STAND Waitlist"), using
 * the audience's public embedded-form address. No API key, no app server.
 * The ids below are the public ones from Mailchimp's embed code.
 */
const ENDPOINT = "https://standkids.us5.list-manage.com/subscribe/post-json";
const U = "0962c7f24bf654596f75ba468";
const AUDIENCE_ID = "3f75d20cab";
const FORM_ID = "00832ee0f0";

export const MAILCHIMP_TAGS = {
  signup: "4021482", // Website signup
  emailBox: "4021483", // Website email box
  readyToEnroll: "4021484", // Ready to enroll
} as const;

export const MAILCHIMP_FAILED =
  "We couldn't add you just now. Please try again, or email hello@standkids.com.";

/** "already" = the email was on the list, so Mailchimp saved none of the new answers. */
export type MailchimpResult = "added" | "already" | "failed";

/** Mailchimp's public form endpoint has no CORS, so this is a JSONP request. */
export function mailchimpSubscribe(
  fields: Record<string, string>,
  tags: string[],
): Promise<MailchimpResult> {
  return new Promise((resolve) => {
    const callback = `mc_cb_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const params = new URLSearchParams({ u: U, id: AUDIENCE_ID, f_id: FORM_ID });
    for (const [key, value] of Object.entries(fields)) {
      if (value) params.set(key, value.slice(0, 255));
    }
    params.set("tags", tags.join(","));
    params.set(`b_${U}_${AUDIENCE_ID}`, ""); // Mailchimp's bot trap, left empty
    params.set("c", callback);

    const script = document.createElement("script");
    const w = window as unknown as Record<string, unknown>;
    let timer = 0;
    const finish = (result: MailchimpResult) => {
      window.clearTimeout(timer);
      script.remove();
      w[callback] = () => {};
      resolve(result);
    };
    w[callback] = (data: { result?: string; msg?: string }) => {
      if (data?.result === "success") finish("added");
      else if (/already subscribed/i.test(data?.msg ?? "")) finish("already");
      else finish("failed");
    };
    timer = window.setTimeout(() => finish("failed"), 10000);
    script.onerror = () => finish("failed");
    script.src = `${ENDPOINT}?${params.toString()}`;
    document.head.appendChild(script);
  });
}

/** The audience's phone field takes US numbers only; anything else is left out. */
export function mailchimpPhone(phone: string | undefined): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone ?? "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}
