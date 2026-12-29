/**
 * Finds Wedding Recon billing receipts in this Gmail account.
 *
 * Runs inside your own Google account with read-only access. The website calls
 * it with a password and gets back only: service, amount, date, receipt number
 * and message id. No subject, sender or email text ever leaves this script.
 *
 * Setup steps: scripts/receipts-apps-script/README.md
 */

const FIRST_DAY = "2026-06-01";
const PAID = /receipt|payment received|invoice.*paid|payment confirm/i;

/**
 * The only senders searched. `from` is matched against the whole address, so a
 * lookalike domain does not pass. `text` narrows a sender that also bills for
 * personal things. An amount that cannot be read is sent back as null.
 */
const SERVICES = [
  {
    category: "google_apis",
    search: "payments-noreply@google.com",
    from: /^payments-noreply@google\.com$/,
    subject: /received your payment|payment received/i,
    text: /Payment for:\s*Google Cloud/i,
  },
  {
    category: "email",
    search: "payments-noreply@google.com",
    from: /^payments-noreply@google\.com$/,
    subject: /^Google Workspace: Payment received/i,
  },
  {
    category: "google_ads",
    search: "payments-noreply@google.com",
    from: /^payments-noreply@google\.com$/,
    subject: /received your payment|payment received/i,
    text: /Google Ads/i,
  },
  {
    category: "meta_ads",
    search: "facebook.com OR facebookmail.com OR meta.com",
    from: /@([\w-]+\.)*(facebook|facebookmail|meta)\.com$/,
    subject: /\bads?\b.*receipt|receipt.*\bads?\b/i,
  },
  {
    category: "supabase",
    search: "supabase.com",
    from: /@([\w-]+\.)*supabase\.com$/,
    subject: PAID,
  },
  {
    category: "domain",
    search: "notify.cloudflare.com",
    from: /@notify\.cloudflare\.com$/,
    subject: /^Purchase confirmed/i,
  },
  {
    category: "vercel",
    search: "vercel.com",
    from: /@([\w-]+\.)*vercel\.com$/,
    subject: PAID,
  },
  {
    category: "email",
    search: "resend.com",
    from: /@([\w-]+\.)*resend\.com$/,
    subject: PAID,
  },
  {
    category: "posthog",
    search: "posthog.com",
    from: /@([\w-]+\.)*posthog\.com$/,
    subject: PAID,
  },
  {
    category: "ai",
    search: "anthropic.com",
    from: /@([\w-]+\.)*anthropic\.com$/,
    subject: PAID,
  },
];

/** Run this once by hand. It asks for access and prints the password. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty("SECRET");
  if (!secret) {
    secret = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
    props.setProperty("SECRET", secret);
  }
  const found = findReceipts(FIRST_DAY);
  console.log("RECEIPTS_SCRIPT_SECRET = " + secret);
  console.log("Receipts found: " + found.length);
  found.forEach((r) => console.log(JSON.stringify(r)));
}

/** What the website calls. */
function doPost(e) {
  const reply = (body) =>
    ContentService.createTextOutput(JSON.stringify(body)).setMimeType(
      ContentService.MimeType.JSON,
    );
  try {
    const input = JSON.parse(e.postData.contents);
    const secret =
      PropertiesService.getScriptProperties().getProperty("SECRET");
    if (!secret || input.secret !== secret) return reply({ error: "denied" });
    const since = /^20\d\d-\d\d-\d\d$/.test(input.since)
      ? input.since
      : FIRST_DAY;
    return reply({ receipts: findReceipts(since) });
  } catch (err) {
    console.error(err);
    return reply({ error: "failed" });
  }
}

function findReceipts(since) {
  const senders = [...new Set(SERVICES.map((s) => s.search))].join(" OR ");
  const q =
    "from:(" +
    senders +
    ") subject:(receipt OR payment OR purchase OR invoice) after:" +
    since.replace(/-/g, "/");
  const receipts = [];
  let pageToken;
  do {
    const page = Gmail.Users.Messages.list("me", {
      q: q,
      maxResults: 100,
      pageToken: pageToken,
    });
    (page.messages || []).forEach((m) => {
      const receipt = readReceipt(
        Gmail.Users.Messages.get("me", m.id, { format: "full" }),
      );
      if (receipt) receipts.push(receipt);
    });
    pageToken = page.nextPageToken;
  } while (pageToken);
  return receipts;
}

/** One Gmail message to a receipt, or null when it is not one we want. */
function readReceipt(message) {
  const header = (name) => {
    const h = message.payload.headers.find(
      (x) => x.name.toLowerCase() === name,
    );
    return h ? h.value : "";
  };
  const from = header("from");
  const address = (from.match(/<([^<>]+)>\s*$/) || [null, from])[1]
    .trim()
    .toLowerCase();
  const subject = header("subject");
  const candidates = SERVICES.filter(
    (s) => s.from.test(address) && s.subject.test(subject),
  );
  if (!candidates.length) return null;

  const text = subject + "\n" + bodyText(message.payload);
  const service = candidates.find((s) => !s.text || s.text.test(text));
  if (!service) return null;

  const sent = new Date(Number(message.internalDate));
  const amount = readAmount(text);
  return {
    id: message.id,
    category: service.category,
    amount_cents: amount,
    charged_on: readDate(text, sent),
    reference: readReference(text),
  };
}

function readAmount(text) {
  const money = "\\$\\s?(\\d{1,3}(?:,\\d{3})+\\.\\d{2}|\\d+\\.\\d{2})";
  const m =
    text.match(
      new RegExp(
        "(?:amount (?:paid|billed|charged|of)|payment of|purchase of|total paid)[^$]{0,30}" +
          money,
        "i",
      ),
    ) || text.match(new RegExp(money));
  return m ? Math.round(Number(m[1].replace(/,/g, "")) * 100) : null;
}

/** The date written in the email if it is near the send date, else that. */
function readDate(text, sent) {
  const day = (d) =>
    Utilities.formatDate(d, "America/Los_Angeles", "yyyy-MM-dd");
  const m = text.match(
    /(?:paid|received|applied)[^$]{0,60}?\bon ((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}, 20\d\d)/i,
  );
  if (m) {
    // Noon UTC is the same calendar day in Los Angeles.
    const written = new Date(m[1].replace(".", "") + " 12:00:00 UTC");
    if (Math.abs(written - sent) < 7 * 24 * 60 * 60 * 1000)
      return day(written);
  }
  return day(sent);
}

function readReference(text) {
  const m =
    text.match(/Payment ID:\s*([A-Z]+ \w+)/) ||
    text.match(/(?:invoice|receipt)[^#\n]{0,60}#([\w-]{4,40})/i);
  return m ? m[1] : null;
}

/** Every text part, with HTML turned into plain words. */
function bodyText(part) {
  let text = "";
  if (part.body && part.body.data && /^text\//.test(part.mimeType)) {
    // The Gmail service hands back bytes; the raw API would give base64.
    const bytes =
      typeof part.body.data === "string"
        ? Utilities.base64DecodeWebSafe(part.body.data)
        : part.body.data;
    text = Utilities.newBlob(bytes).getDataAsString("UTF-8");
    if (part.mimeType === "text/html")
      text = text
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;|&#160;/g, " ")
        .replace(/&#36;|&dollar;/g, "$")
        .replace(/&amp;/g, "&");
    text = text.replace(/\s+/g, " ") + "\n";
  }
  return text + (part.parts || []).map(bodyText).join("");
}
