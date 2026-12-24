const CONTROL_CHARS = /[\x00-\x1f\x7f]/u;

// Decoding can add control characters (`%00`), so callers that percent-decode must check again.
export function hasControlChars(value: string): boolean {
  return CONTROL_CHARS.test(value);
}

const DISPLAY_CONTROL_CHARS =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u180e\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u2069\u3164\ufeff\uffa0]/gu;
const CONSENT_CONTROL_CHARS =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u2069\u3164\ufeff\uffa0]/gu;

export function sanitizeLogText(value: string): string {
  return escapeDisplayControls(value, DISPLAY_CONTROL_CHARS);
}

export function sanitizeConsentText(value: string): string {
  return escapeDisplayControls(value, CONSENT_CONTROL_CHARS);
}

function escapeDisplayControls(value: string, controls: RegExp): string {
  return redactUserinfo(value).replace(controls, (control: string) => {
    return "\\u" + control.codePointAt(0)!.toString(16).padStart(4, "0");
  });
}

// Greedy to the last `@` before the path: over-redacting is the safe direction.
export function redactUserinfo(value: string): string {
  return value.replace(/([a-z][a-z0-9+.-]*:\/\/)\/*[^/?#]*@/giu, "$1");
}

export function hasUnredactableCredential(value: string): boolean {
  return (
    // Any `@` left may follow a credential; a legitimate one in a path must be written as %40.
    (value.includes("://") && redactUserinfo(value).includes("@")) ||
    /:\/\/\/+[^/]*@/u.test(value) ||
    urlAuthorities(value).some((authority) => /\s/u.test(authority)) ||
    // Control characters (a NUL especially) can make process launch throw with the raw argv attached.
    CONTROL_CHARS.test(value)
  );
}

export function urlAuthorities(value: string): string[] {
  const found: string[] = [];
  for (let at = value.indexOf("://"); at >= 0; at = value.indexOf("://", at + 3)) {
    const rest = value.slice(at + 3);
    const end = rest.search(/[/?#]/u);
    found.push(end === -1 ? rest : rest.slice(0, end));
  }
  return found;
}
