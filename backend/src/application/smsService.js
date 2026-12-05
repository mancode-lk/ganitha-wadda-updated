const SMSLENZ_URL = "https://smslenz.lk/api/send-sms";

export const normalizeSmsPhone = (phone = "") => {
  const raw = String(phone || "").trim().replace(/\s+/g, "").replace(/-/g, "");

  if (!raw) return "";
  if (raw.startsWith("+94")) return raw;
  if (raw.startsWith("94")) return `+${raw}`;
  if (raw.startsWith("0")) return `+94${raw.slice(1)}`;

  return raw;
};

export const sendSMS = async (contact, message, { fetchImpl = globalThis.fetch, env = process.env } = {}) => {
  if (env.GANITHA_LOCAL_DEVELOPMENT === "1") {
    throw Object.assign(new Error("SMS is disabled in local development. Use a demo account."), { status: 503 });
  }
  const user_id = env.SMSLENZ_USER_ID;
  const api_key = env.SMSLENZ_API_KEY;
  const sender_id = env.SMSLENZ_SENDER_ID;

  if (!user_id || !api_key || !sender_id) {
    throw new Error(
      "SMSlenz env missing. Please set SMSLENZ_USER_ID, SMSLENZ_API_KEY, SMSLENZ_SENDER_ID"
    );
  }

  const cleanContact = normalizeSmsPhone(contact);

  if (!/^\+947\d{8}$/.test(cleanContact)) {
    throw Object.assign(new Error("A valid Sri Lankan mobile number is required"), { status: 400 });
  }

  const cleanMessage = String(message || "").trim();

  if (!cleanMessage || cleanMessage.length > 1500) {
    throw Object.assign(new Error("SMS message must contain 1 to 1500 characters"), { status: 400 });
  }

  const payload = {
    user_id,
    api_key,
    sender_id,
    contact: cleanContact,
    message: cleanMessage,
  };

  try {
    const response = await fetchImpl(SMSLENZ_URL, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(30000), redirect: "error",
    });
    const data = await response.json();
    // Official provider contract: success is a boolean, never inferred from a free-text message.
    if (!response.ok || data?.success !== true || data?.data?.status !== "success") throw new Error("SMS provider rejected the request");
    return data;
  } catch {
    // Provider responses may contain the OTP, recipient or account balance. Never log or expose them.
    throw Object.assign(new Error("The verification SMS could not be sent. Please try again later."), { status: 502 });
  }
};
