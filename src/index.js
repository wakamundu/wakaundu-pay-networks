const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });

const uid = () => crypto.randomUUID();

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)]
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

function base64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function unbase64(value) {
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const result = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 310000,
      hash: "SHA-256"
    },
    key,
    256
  );

  return `pbkdf2$310000$${base64(salt)}$${base64(result)}`;
}

async function verifyPassword(password, stored) {
  try {
    const [algorithm, iterations, saltText, hashText] =
      stored.split("$");

    if (algorithm !== "pbkdf2") return false;

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"]
    );

    const result = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: unbase64(saltText),
        iterations: Number(iterations),
        hash: "SHA-256"
      },
      key,
      256
    );

    return base64(result) === hashText;
  } catch {
    return false;
  }
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map(x => x.trim())
    .filter(Boolean);

  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, Idempotency-Key",
    "Vary": "Origin"
  };

  if (allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

function response(data, request, env, status = 200) {
  const headers = corsHeaders(request, env);
  headers["Content-Type"] = "application/json";

  return new Response(JSON.stringify(data), {
    status,
    headers
  });
}

async function body(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function bearer(request) {
  const value = request.headers.get("Authorization") || "";
  return value.startsWith("Bearer ")
    ? value.slice(7).trim()
    : null;
}

async function authenticate(request, env) {
  const token = bearer(request);
  if (!token) return null;

  const tokenHash = await sha256(token);

  return await env.DB.prepare(`
    SELECT
      a.id AS auth_id,
      a.member_id,
      a.role,
      a.status AS auth_status,
      m.full_name,
      m.phone,
      m.status AS member_status,
      m.kyc_status
    FROM api_sessions s
    JOIN auth_users a ON a.id = s.user_id
    JOIN members m ON m.id = a.member_id
    WHERE s.token_hash = ?
      AND s.expires_at > CURRENT_TIMESTAMP
    LIMIT 1
  `).bind(tokenHash).first();
}

async function createSession(authId, env) {
  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const token = base64(tokenBytes);
  const tokenHash = await sha256(token);

  const ttl = Math.max(
    3600,
    Number(env.SESSION_TTL_SECONDS || 604800)
  );

  await env.DB.prepare(`
    INSERT INTO api_sessions
      (token_hash, user_id, expires_at)
    VALUES (?, ?, datetime('now', '+' || ? || ' seconds'))
  `).bind(tokenHash, authId, ttl).run();

  return token;
}

async function requireActiveUser(request, env) {
  const user = await authenticate(request, env);

  if (!user) {
    return { error: "UNAUTHENTICATED" };
  }

  if (user.auth_status !== "ACTIVE" ||
      user.member_status !== "ACTIVE") {
    return { error: "ACCOUNT_NOT_ACTIVE" };
  }

  return { user };
}

async function audit(env, actor, action, targetType, targetId, details = {}) {
  await env.DB.prepare(`
    INSERT INTO wp_audit_logs
      (id, actor_auth_id, action, target_type, target_id, details_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    uid(),
    actor?.auth_id || null,
    action,
    targetType || null,
    targetId || null,
    JSON.stringify(details)
  ).run();
}

async function register(request, env) {
  const data = await body(request);

  if (!data) return { error: "Invalid JSON" };

  const name = String(data.full_name || "").trim();
  const phone = String(data.phone || "").trim();
  const password = String(data.password || "");

  if (name.length < 2 || name.length > 100) {
    return { error: "Enter your full name." };
  }

  if (!/^2547\d{8}$/.test(phone)) {
    return { error: "Phone must use format 2547XXXXXXXX." };
  }

  if (password.length < 10 || password.length > 128) {
    return { error: "Password must be 10–128 characters." };
  }

  const existing = await env.DB.prepare(
    "SELECT id FROM members WHERE phone = ? LIMIT 1"
  ).bind(phone).first();

  if (existing) {
    return { error: "Phone number is already registered." };
  }

  const memberId = uid();
  const authId = uid();
  const walletId = uid();
  const passwordHash = await hashPassword(password);

  try {
    await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO members
          (id, full_name, phone, status, kyc_status)
        VALUES (?, ?, ?, 'PENDING', 'NOT_SUBMITTED')
      `).bind(memberId, name, phone),

      env.DB.prepare(`
        INSERT INTO auth_users
          (id, member_id, role, password_hash, status)
        VALUES (?, ?, 'CUSTOMER', ?, 'PENDING')
      `).bind(authId, memberId, passwordHash),

      env.DB.prepare(`
        INSERT INTO wallets
          (wallet_id, member_id, available_balance,
           savings_balance, locked_balance)
        VALUES (?, ?, 0, 0, 0)
      `).bind(walletId, memberId)
    ]);

    return {
      success: true,
      message: "Registration received. Submit KYC and wait for admin approval.",
      member_id: memberId,
      account_status: "PENDING"
    };
  } catch (error) {
    return { error: "Registration could not be completed." };
  }
}

async function login(request, env) {
  const data = await body(request);
  if (!data) return { error: "Invalid JSON" };

  const phone = String(data.phone || "").trim();
  const password = String(data.password || "");

  const user = await env.DB.prepare(`
    SELECT a.id, a.member_id, a.password_hash, a.status,
           a.role, m.full_name, m.phone, m.status AS member_status
    FROM auth_users a
    JOIN members m ON m.id = a.member_id
    WHERE m.phone = ?
    LIMIT 1
  `).bind(phone).first();

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return { error: "Invalid phone number or password." };
  }

  if (user.status !== "ACTIVE" ||
      user.member_status !== "ACTIVE") {
    return {
      error: "ACCOUNT_PENDING",
      message: "Your account is awaiting admin approval."
    };
  }

  const token = await createSession(user.id, env);

  return {
    success: true,
    token,
    user: {
      member_id: user.member_id,
      full_name: user.full_name,
      phone: user.phone,
      role: user.role
    }
  };
}

async function profile(user, env) {
  const wallet = await env.DB.prepare(`
    SELECT available_balance, savings_balance, locked_balance
    FROM wallets
    WHERE member_id = ?
  `).bind(user.member_id).first();

  return {
    member: {
      id: user.member_id,
      full_name: user.full_name,
      phone: user.phone,
      account_status: user.member_status,
      kyc_status: user.kyc_status,
      role: user.role
    },
    wallet: wallet || {
      available_balance: 0,
      savings_balance: 0,
      locked_balance: 0
    }
  };
}

async function submitKyc(request, user, env) {
  const data = await body(request);
  if (!data) return { error: "Invalid JSON" };

  const idType = String(data.id_type || "").trim();
  const idNumber = String(data.id_number || "").trim();

  if (!["NATIONAL_ID", "PASSPORT"].includes(idType)) {
    return { error: "Select NATIONAL_ID or PASSPORT." };
  }

  if (idNumber.length < 5 || idNumber.length > 40) {
    return { error: "Enter a valid identification number." };
  }

  if (!env.KYC_ENCRYPTION_KEY) {
    return {
      error: "KYC submission is not configured. Contact the administrator."
    };
  }

  const existing = await env.DB.prepare(`
    SELECT id FROM wp_kyc_secure WHERE member_id = ?
  `).bind(user.member_id).first();

  if (existing) {
    return { error: "A KYC application already exists. Contact admin for changes." };
  }

  const rawKey = unbase64(env.KYC_ENCRYPTION_KEY);

  if (rawKey.length !== 32) {
    return { error: "KYC encryption configuration is invalid." };
  }

  const key = await crypto.subtle.importKey(
    "raw",
    rawKey,
    "AES-GCM",
    false,
    ["encrypt"]
  );

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(idNumber)
  );

  const ciphertext =
    `${base64(iv)}.${base64(encrypted)}`;

  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO wp_kyc_secure
        (id, member_id, id_type, id_number_ciphertext)
      VALUES (?, ?, ?, ?)
    `).bind(uid(), user.member_id, idType, ciphertext),

    env.DB.prepare(`
      UPDATE members
      SET kyc_status = 'PENDING'
      WHERE id = ?
    `).bind(user.member_id),

    env.DB.prepare(`
      INSERT INTO kyc_applications
        (id, member_id, id_type, id_number, status)
      VALUES (?, ?, ?, ?, 'PENDING')
    `).bind(uid(), user.member_id, idType, "ENCRYPTED_IN_WP_KYC_SECURE")
  ]);

  return {
    success: true,
    message: "KYC submitted for admin review."
  };
}

async function adminPending(env) {
  return await env.DB.prepare(`
    SELECT
      m.id AS member_id,
      m.full_name,
      m.phone,
      m.status,
      m.kyc_status,
      m.created_at
    FROM members m
    WHERE m.status = 'PENDING'
    ORDER BY m.created_at ASC
  `).all();
}

async function approveMember(request, admin, env, memberId) {
  const data = await body(request);
  if (!data || !["ACTIVE", "REJECTED"].includes(data.decision)) {
    return { error: "Decision must be ACTIVE or REJECTED." };
  }

  const member = await env.DB.prepare(`
    SELECT id FROM members WHERE id = ?
  `).bind(memberId).first();

  if (!member) return { error: "Member not found." };

  const status = data.decision;

  await env.DB.batch([
    env.DB.prepare(`
      UPDATE members SET status = ? WHERE id = ?
    `).bind(status, memberId),

    env.DB.prepare(`
      UPDATE auth_users SET status = ? WHERE member_id = ?
    `).bind(status, memberId)
  ]);

  await audit(
    env,
    admin,
    `MEMBER_${status}`,
    "MEMBER",
    memberId
  );

  return {
    success: true,
    member_id: memberId,
    status
  };
}

CREATE TABLE IF NOT EXISTS wp_transfer_guard (
  ok INTEGER NOT NULL CHECK (ok = 1)
);

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(request, env)
    });
  }

  if (method === "GET" && path === "/") {
    return response({
      service: "WAKUNDU-PAY NETWORKS API",
      status: "online",
      version: "2.0.0"
    }, request, env);
  }

  if (method === "GET" && path === "/api/health") {
    try {
      await env.DB.prepare("SELECT 1").first();
      return response({
        success: true,
        api: "online",
        database: "connected"
      }, request, env);
    } catch {
      return response({
        success: false,
        api: "online",
        database: "error"
      }, request, env, 503);
    }
  }

  if (method === "POST" && path === "/api/register") {
    const result = await register(request, env);
    return response(result, request, env, result.error ? 400 : 201);
  }

  if (method === "POST" && path === "/api/login") {
    const result = await login(request, env);
    const status = result.token ? 200 :
      result.error === "ACCOUNT_PENDING" ? 403 : 400;
    return response(result, request, env, status);
  }

  const auth = await authenticate(request, env);

  if (!auth) {
    return response({ error: "Please log in." }, request, env, 401);
  }

  if (method === "POST" && path === "/api/logout") {
    const token = bearer(request);
    await env.DB.prepare(`
      DELETE FROM api_sessions WHERE token_hash = ?
    `).bind(await sha256(token)).run();

    return response({ success: true }, request, env);
  }

  if (method === "GET" && path === "/api/profile") {
    if (auth.auth_status !== "ACTIVE" ||
        auth.member_status !== "ACTIVE") {
      return response({
        error: "Your account is awaiting admin approval."
      }, request, env, 403);
    }

    return response(await profile(auth, env), request, env);
  }

  if (method === "GET" && path === "/api/wallet") {
    if (auth.auth_status !== "ACTIVE" ||
        auth.member_status !== "ACTIVE") {
      return response({ error: "Account not active." }, request, env, 403);
    }

    const wallet = await env.DB.prepare(`
      SELECT available_balance, savings_balance, locked_balance
      FROM wallets WHERE member_id = ?
    `).bind(auth.member_id).first();

    return response({ wallet }, request, env);
  }

  if (method === "POST" && path === "/api/kyc") {
    if (auth.auth_status !== "ACTIVE" ||
        auth.member_status !== "ACTIVE") {
      return response({ error: "Account not active." }, request, env, 403);
    }

    const result = await submitKyc(request, auth, env);
    return response(result, request, env, result.error ? 400 : 201);
  }

  if (auth.auth_status !== "ACTIVE" ||
      auth.member_status !== "ACTIVE") {
    return response({
      error: "Your account is awaiting admin approval."
    }, request, env, 403);
  }

  if (method === "POST" && path === "/api/transfers") {
    const result = await transferMoney(request, auth, env);
    return response(result, request, env, result.error ? 400 : 200);
  }

  if (method === "GET" && path === "/api/transactions") {
    const result = await transactionHistory(auth, env, url);
    return response(result, request, env);
  }

  if (auth.role !== "ADMIN") {
    return response({ error: "Administrator access required." }, request, env, 403);
  }

  if (method === "GET" && path === "/api/admin/pending-members") {
    return response(await adminPending(env), request, env);
  }

  const approvalMatch = path.match(/^\/api\/admin\/members\/([^/]+)\/decision$/);

  if (method === "POST" && approvalMatch) {
    const result = await approveMember(
      request,
      auth,
      env,
      approvalMatch[1]
    );

    return response(result, request, env, result.error ? 400 : 200);
  }

  return response({ error: "Route not found." }, request, env, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      console.error("WAKUNDU-PAY API error:", error);

      return response({
        error: "Internal server error."
      }, request, env, 500);
    }
  }
};

async function transferMoney(request, user, env) {
  const data = await body(request);
  if (!data) return { error: "Invalid JSON" };

  const amount = Number(data.amount_kes);
  const recipientPhone = String(data.recipient_phone || "").trim();
  const description = String(data.description || "Wallet transfer").trim();

  if (!Number.isSafeInteger(amount) || amount < 1) {
    return { error: "Amount must be a whole KES amount greater than zero." };
  }

  const maxTransfer = Number(env.MAX_TRANSFER_KES || 100000);
  if (amount > maxTransfer) {
    return { error: `Maximum transfer is KES ${maxTransfer}.` };
  }

  if (!/^2547\d{8}$/.test(recipientPhone)) {
    return { error: "Recipient phone must use format 2547XXXXXXXX." };
  }

  if (recipientPhone === user.phone) {
    return { error: "You cannot transfer money to yourself." };
  }

  const idempotencyKey =
    request.headers.get("Idempotency-Key") || "";

  if (!/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey)) {
    return {
      error: "A unique Idempotency-Key of 16–100 characters is required."
    };
  }

  const recipient = await env.DB.prepare(`
    SELECT m.id, m.phone, m.full_name
    FROM members m
    JOIN auth_users a ON a.member_id = m.id
    WHERE m.phone = ?
      AND m.status = 'ACTIVE'
      AND a.status = 'ACTIVE'
    LIMIT 1
  `).bind(recipientPhone).first();

  if (!recipient) {
    return { error: "Recipient not found or account is not active." };
  }

  const senderWallet = await env.DB.prepare(`
    SELECT available_balance
    FROM wallets
    WHERE member_id = ?
  `).bind(user.member_id).first();

  if (!senderWallet) {
    return { error: "Sender wallet not found." };
  }

  if (senderWallet.available_balance < amount) {
    return { error: "Insufficient wallet balance." };
  }

  const scope = `TRANSFER:${user.member_id}`;
  const requestHash = await sha256(
    `${user.member_id}|${recipient.id}|${amount}|${description}`
  );

  const previous = await env.DB.prepare(`
    SELECT request_hash, response_json, status
    FROM wp_idempotency
    WHERE scope = ? AND idempotency_key = ?
  `).bind(scope, idempotencyKey).first();

  if (previous) {
    if (previous.request_hash !== requestHash) {
      return {
        error: "This idempotency key was already used for a different request."
      };
    }

    if (previous.response_json) {
      return JSON.parse(previous.response_json);
    }

    return {
      error: "This transfer request is still being processed. Check history before retrying."
    };
  }

  const transactionId = uid();
  const reference = `WPN-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
  const debitEntryId = uid();
  const creditEntryId = uid();
  const idemId = uid();

  const statements = [
    env.DB.prepare(`
      INSERT INTO wp_idempotency
        (id, scope, idempotency_key, request_hash, status)
      VALUES (?, ?, ?, ?, 'PROCESSING')
    `).bind(idemId, scope, idempotencyKey, requestHash),

    env.DB.prepare(`
      INSERT INTO wp_transactions
        (id, member_id, counterparty_member_id,
         transaction_type, amount_kes, fee_kes,
         status, reference, description, idempotency_key)
      VALUES (?, ?, ?, 'TRANSFER', ?, 0,
              'PENDING', ?, ?, ?)
    `).bind(
      transactionId,
      user.member_id,
      recipient.id,
      amount,
      reference,
      description.slice(0, 200),
      idempotencyKey
    ),

    env.DB.prepare(`
      UPDATE wallets
      SET available_balance = available_balance - ?
      WHERE member_id = ?
        AND available_balance >= ?
        AND EXISTS (
          SELECT 1 FROM members m
          JOIN auth_users a ON a.member_id = m.id
          WHERE m.id = ?
            AND m.status = 'ACTIVE'
            AND a.status = 'ACTIVE'
        )
    `).bind(amount, user.member_id, amount, user.member_id),

    env.DB.prepare(`
      INSERT INTO wp_transfer_guard (ok)
      VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END)
    `),

    env.DB.prepare(`
      INSERT INTO wp_ledger_entries
        (id, transaction_id, member_id, entry_type,
         delta_kes, balance_after_kes)
      SELECT ?, ?, ?, 'TRANSFER_DEBIT', ?, available_balance
      FROM wallets
      WHERE member_id = ?
    `).bind(
      debitEntryId,
      transactionId,
      user.member_id,
      -amount,
      user.member_id
    ),

    env.DB.prepare(`
      UPDATE wallets
      SET available_balance = available_balance + ?
      WHERE member_id = ?
        AND EXISTS (
          SELECT 1 FROM members m
          JOIN auth_users a ON a.member_id = m.id
          WHERE m.id = ?
            AND m.status = 'ACTIVE'
            AND a.status = 'ACTIVE'
        )
    `).bind(amount, recipient.id, recipient.id),

    env.DB.prepare(`
      INSERT INTO wp_transfer_guard (ok)
      VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END)
    `),

    env.DB.prepare(`
      INSERT INTO wp_ledger_entries
        (id, transaction_id, member_id, entry_type,
         delta_kes, balance_after_kes)
      SELECT ?, ?, ?, 'TRANSFER_CREDIT', ?, available_balance
      FROM wallets
      WHERE member_id = ?
    `).bind(
      creditEntryId,
      transactionId,
      recipient.id,
      amount,
      recipient.id
    ),

    env.DB.prepare(`
      UPDATE wp_transactions
      SET status = 'COMPLETED',
          completed_at = CURRENT_TIMESTAMP
      WHERE id = ?
        AND EXISTS (
          SELECT 1 FROM wp_ledger_entries
          WHERE transaction_id = ?
            AND entry_type = 'TRANSFER_DEBIT'
        )
        AND EXISTS (
          SELECT 1 FROM wp_ledger_entries
          WHERE transaction_id = ?
            AND entry_type = 'TRANSFER_CREDIT'
        )
    `).bind(transactionId, transactionId, transactionId),

    env.DB.prepare(`
      DELETE FROM wp_transfer_guard
    `)
  ];

  try {
    await env.DB.batch(statements);
  } catch (error) {
    console.error("Transfer batch failed:", error);

    const existing = await env.DB.prepare(`
      SELECT response_json, status
      FROM wp_idempotency
      WHERE scope = ? AND idempotency_key = ?
    `).bind(scope, idempotencyKey).first();

    if (existing?.response_json) {
      return JSON.parse(existing.response_json);
    }

    return {
      error: "Transfer was not completed. Check your balance and transaction history before retrying."
    };
  }

  const senderAfter = await env.DB.prepare(`
    SELECT available_balance FROM wallets WHERE member_id = ?
  `).bind(user.member_id).first();

  const result = {
    success: true,
    message: "Transfer completed.",
    reference,
    amount_kes: amount,
    recipient: recipient.full_name,
    available_balance: senderAfter?.available_balance ?? null
  };

  await env.DB.prepare(`
    UPDATE wp_idempotency
    SET status = 'COMPLETED', response_json = ?
    WHERE scope = ? AND idempotency_key = ?
  `).bind(JSON.stringify(result), scope, idempotencyKey).run();

  await audit(
    env,
    user,
    "WALLET_TRANSFER",
    "TRANSACTION",
    transactionId,
    { reference, amount_kes: amount }
  );

  return result;
}

async function transactionHistory(user, env, url) {
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const limit = Math.min(
    50,
    Math.max(1, Number(url.searchParams.get("limit") || 20))
  );
  const offset = (page - 1) * limit;

  const rows = await env.DB.prepare(`
    SELECT
      t.id,
      t.reference,
      t.transaction_type,
      t.amount_kes,
      t.fee_kes,
      t.status,
      t.description,
      t.created_at,
      t.completed_at,
      CASE
        WHEN t.member_id = ? THEN 'OUT'
        ELSE 'IN'
      END AS direction,
      CASE
        WHEN t.member_id = ? THEN receiver.full_name
        ELSE sender.full_name
      END AS other_party
    FROM wp_transactions t
    LEFT JOIN members sender ON sender.id = t.member_id
    LEFT JOIN members receiver ON receiver.id = t.counterparty_member_id
    WHERE t.member_id = ?
       OR t.counterparty_member_id = ?
    ORDER BY t.created_at DESC
    LIMIT ? OFFSET ?
  `).bind(
    user.member_id,
    user.member_id,
    user.member_id,
    user.member_id,
    limit,
    offset
  ).all();

  return {
    success: true,
    page,
    limit,
    transactions: rows.results || []
  };
  }
