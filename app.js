/* CENTRAL MANAGEMENT REPORTING */

function centralReportData(key) {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    return Array.isArray(data) ? data : [];
  } catch (error) {
    return [];
  }
}

function centralReportSafe(value) {
  return String(value ?? "").replace(/[&<>"']/g, function(character) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[character];
  });
}

function centralReportTable(data) {
  if (!data.length) return "<p>No records found.</p>";

  const columns = [...new Set(
    data.flatMap(item => Object.keys(item))
  )];

  return "<div style='overflow-x:auto'><table style='width:100%;border-collapse:collapse;font-size:12px;'>" +
    "<tr>" +
    columns.map(column =>
      "<th style='padding:7px;border-bottom:1px solid #c69a36;'>" +
      centralReportSafe(column) + "</th>"
    ).join("") +
    "</tr>" +
    data.map(item =>
      "<tr>" +
      columns.map(column =>
        "<td style='padding:7px;border-bottom:1px solid #345;'>" +
        centralReportSafe(item[column]) + "</td>"
      ).join("") +
      "</tr>"
    ).join("") +
    "</table></div>";
}

function loadCentralAdminReports() {
  const customers = centralReportData("wakaunduCustomers");
  const transactions = centralReportData("wakaunduTransactions");
  const chamas = centralReportData("wakaunduChamas");
  const callbacks = centralReportData("wakaunduCallbacks");

  document.getElementById("centralCustomersCount").textContent = customers.length;
  document.getElementById("centralTransactionsCount").textContent = transactions.length;
  document.getElementById("centralChamaCount").textContent = chamas.length;
  document.getElementById("centralCallbacksCount").textContent = callbacks.length;

  document.getElementById("centralCustomersTable").innerHTML =
    centralReportTable(customers.map(customer => ({
      "Member Name": customer.name || customer.customerName || "",
      "Phone": customer.phone || customer.customerPhone || "",
      "Registration Date": customer.registrationDate || customer.createdAt || customer.date || "Not recorded"
    })));

  document.getElementById("centralTransactionsTable").innerHTML =
    centralReportTable(transactions);

  document.getElementById("centralChamaTable").innerHTML =
    centralReportTable(chamas);

  document.getElementById("centralCallbacksTable").innerHTML =
    centralReportTable(callbacks);

  document.getElementById("centralReportStatus").textContent =
    "Reports refreshed from this browser's demo records.";
}

function exportCentralReport(type) {
  const keys = {
    transactions: "wakaunduTransactions",
    chama: "wakaunduChamas",
    callbacks: "wakaunduCallbacks"
  };

  if (!keys[type]) {
    alert("This report type is not available.");
    return;
  }

  const data = centralReportData(keys[type]);

  if (!data.length) {
    alert("No records available to export.");
    return;
  }

  const columns = [...new Set(
    data.flatMap(item => Object.keys(item))
  )];

  function csvCell(value) {
    let text = String(value ?? "");

    // Protect spreadsheet users from formula injection.
    if (/^[\s]*[=+\-@]/.test(text)) {
      text = "'" + text;
    }

    return '"' + text.replace(/"/g, '""') + '"';
  }

  const csv = [
    columns.map(csvCell).join(","),
    ...data.map(item =>
      columns.map(column => csvCell(item[column])).join(",")
    )
  ].join("\n");

  const blob = new Blob(["\uFEFF" + csv], {
    type: "text/csv;charset=utf-8;"
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "wakaundupay-" + type + "-report.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}


;
/* ===== ORIGINAL SCRIPT BOUNDARY ===== */


(function(){

const SUPPORT_PHONE = "";

const API_BASE = "https://wakaundupay-api.livntesy.workers.dev";


async function apiRequest(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };

  const token = sessionStorage.getItem("wakaunduApiToken");

  if (token) {
    headers.Authorization = "Bearer " + token;
  }

  const response = await fetch(API_BASE + path, {
    ...options,
    headers
  });

  let data = {};

  try {
    data = await response.json();
  } catch (error) {
    data = {};
  }

  // Handle invalid or expired authentication.
  if (response.status === 401) {
    clearLoginSession();

    document.querySelectorAll(".panel").forEach(panel => {
      panel.style.display = "none";
    });

    const memberDashboard =
      document.getElementById("memberDashboardContent");

    const publicPortal =
      document.getElementById("publicPortal");

    if (memberDashboard) {
      memberDashboard.style.display = "none";
    }

    if (publicPortal) {
      publicPortal.style.display = "block";
    }

    updateLoggedInDisplay();

    throw new Error(
      data.message ||
      data.error ||
      "Invalid credentials or expired session. Please log in again."
    );
  }

  // Handle other server errors.
  if (!response.ok || data.success === false) {
    throw new Error(
      data.message ||
      data.error ||
      "Server request failed. Please try again."
    );
  }

  return data;
}

function getSaved(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch(error) {
    return fallback;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch(error) {
    return false;
  }
}

let customers = getSaved("wakaunduCustomers", []);
let transactions = getSaved("wakaunduTransactions", []);
let wallets = getSaved("wakaunduWallets", {});

let currentRole = null;
let currentCustomer = null;

let transactionPINVerified = false;
let transactionPINAttempts = 0;
let transactionPINLocked = false;

let chamaGroups = getSaved("wakaunduChamas", []);
let chamaMembers = getSaved("wakaunduChamaMembers", []);
let chamaContributions = getSaved("wakaunduChamaContributions", []);
let chamaCertificates = getSaved("wakaunduChamaCertificates", []);

let selectedChamaGroup = null;
let currentChamaGroup = null;
let currentChamaMember = null;

/* ACTIVITY TRACKING FOR DORMANCY REVIEW */
function recordMemberActivity(customer) {
  if (!customer) return;
  customer.lastActivity = new Date().toISOString();
  save("wakaunduCustomers", customers);
}

function recordChamaActivity(group) {
  if (!group) return;
  group.lastActivity = new Date().toISOString();
  save("wakaunduChamas", chamaGroups);
}

/* WAKauNduPAY — AUTHORITATIVE WALLET HANDLING
   Server balances are authoritative for members.
   No fabricated starting balances or browser-side credits.
*/

function getWallet() {
  let walletId;

  if (currentRole === "ceo") {
    walletId = "CEO";
  } else if (currentRole === "member" && currentCustomer) {
    walletId = "MEMBER_" + currentCustomer.id;
  } else {
    return null;
  }

  if (!wallets[walletId]) {
    wallets[walletId] = {
      available: 0,
      savings: 0,
      locked: 0
    };
  }

  const wallet = wallets[walletId];

  wallet.available = Number(wallet.available) || 0;
  wallet.savings = Number(wallet.savings) || 0;
  wallet.locked = Number(wallet.locked) || 0;

  return wallet;
}

/* LOAD THE AUTHENTICATED MEMBER WALLET FROM CLOUDFLARE */
async function refreshMemberWallet() {
  if (currentRole !== "member" || !currentCustomer) {
    return false;
  }

  try {
    const data = await apiRequest("/api/wallet");

    if (!data || data.success !== true || !data.wallet) {
      throw new Error(
        data?.message || "Cloudflare did not return a valid wallet."
      );
    }

    const serverWallet = data.wallet;
    const walletId = "MEMBER_" + currentCustomer.id;

    wallets[walletId] = {
      available: Number(
        serverWallet.availableBalance ??
        serverWallet.available_balance ??
        serverWallet.available ??
        0
      ),
      savings: Number(
        serverWallet.savingsBalance ??
        serverWallet.savings_balance ??
        serverWallet.savings ??
        0
      ),
      locked: Number(
        serverWallet.lockedBalance ??
        serverWallet.locked_balance ??
        serverWallet.locked ??
        0
      )
    };

    save("wakaunduWallets", wallets);

    renderBalance();

    return true;

  } catch (error) {
    console.error("Server wallet loading failed:", error);

    const balance = document.getElementById("accountBalance");

    if (balance) {
      balance.textContent = "Balance unavailable";
    }

    return false;
  }
}

async function createProfilePhoto(file) {
  if (!file) return "";

  if (!file.type.startsWith("image/")) {
    throw new Error("Please select an image.");
  }

  if (file.size > 3 * 1024 * 1024) {
    throw new Error("Photo must be 3 MB or smaller.");
  }

  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Photo could not be read."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Invalid photo."));
    image.src = data;
  });

  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;

  const side = Math.min(img.width, img.height);
  const x = (img.width - side) / 2;
  const y = (img.height - side) / 2;

  canvas.getContext("2d").drawImage(
    img, x, y, side, side, 0, 0, 256, 256
  );

  return canvas.toDataURL("image/jpeg", 0.78);
}

/* CUSTOMER REGISTRATION */
const registrationForm = document.getElementById("registrationForm");

if (registrationForm) {
  registrationForm.addEventListener("submit", async function(event) {
    event.preventDefault();

    const fullName = document.getElementById("customerName").value.trim();
    const phone = document.getElementById("customerPhone").value.trim()
      .replace(/[\s()-]/g, "");
    const idType = document.getElementById("customerIdType").value;
    const idNumber = document.getElementById("customerIdNumber").value.trim();
    const pin = document.getElementById("customerPIN").value;
    const confirmPIN = document.getElementById("confirmPIN").value;
    const message = document.getElementById("registrationMessage");
    const submitButton = registrationForm.querySelector(
      'button[type="submit"]'
    );

    if (!fullName || !phone || !idType || !idNumber) {
      message.textContent = "Please complete all required fields.";
      return;
    }

    if (!/^\d{4}$/.test(pin)) {
      message.textContent = "PIN must contain exactly 4 digits.";
      return;
    }

    if (pin !== confirmPIN) {
      message.textContent = "PINs do not match.";
      return;
    }

    if (submitButton) submitButton.disabled = true;
    message.textContent = "Submitting registration. Please wait...";

    try {
      await apiRequest("/api/register", {
        method: "POST",
        body: JSON.stringify({
          fullName,
          phone,
          idType,
          idNumber,
          pin
        })
      });

      message.textContent =
        "Registration submitted successfully. You can now try member login.";

      registrationForm.reset();

    } catch (error) {
      message.textContent =
        "Registration failed: " + error.message;

    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });
}

/* COMPACT BALANCE DISPLAY */
function renderBalance() {
  const wallet = getWallet();
  if (!wallet) return;

  const formatMoney = amount =>
    "KSh " + Number(amount || 0).toLocaleString("en-KE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

  const balanceElement = document.getElementById("accountBalance");
  const savingsElement = document.getElementById("savingsBalance");
  const ceoAvailable = document.getElementById("ceoAvailableBalance");
  const ceoSavings = document.getElementById("ceoSavingsBalance");

  if (balanceElement) {
    balanceElement.textContent = formatMoney(wallet.available);
  }

  if (savingsElement) {
    savingsElement.textContent = formatMoney(wallet.locked);
  }

  [ceoAvailable, ceoSavings].forEach(element => {
    if (element) {
      element.style.fontSize = "17px";
      element.style.margin = "5px 0";
      element.style.lineHeight = "1.3";
      element.style.overflowWrap = "anywhere";
    }
  });

  if (ceoAvailable && currentRole === "ceo") {
    ceoAvailable.textContent = formatMoney(wallet.available);
  }

  if (ceoSavings && currentRole === "ceo") {
    ceoSavings.textContent =
      formatMoney(wallet.savings + wallet.locked);
  }

  const statementAvailable =
    document.getElementById("statementAvailableBalance");
  const statementSavings =
    document.getElementById("statementSavingsBalance");
  const statementLocked =
    document.getElementById("statementLockedBalance");

  if (statementAvailable)
    statementAvailable.textContent = formatMoney(wallet.available);

  if (statementSavings)
    statementSavings.textContent = formatMoney(wallet.savings);

  if (statementLocked)
    statementLocked.textContent = formatMoney(wallet.locked);

  save("wakaunduWallets", wallets);
}

/* PERSISTENT LOGIN SESSION */
function saveLoginSession() {
  updateLoggedInDisplay();
  const session = {
    role: currentRole,
    customerId: currentCustomer ? currentCustomer.id : null,
    chamaGroupId: currentChamaGroup ? currentChamaGroup.id : null,
    chamaMemberId: currentChamaMember ? currentChamaMember.id : null
  };

  try {
    localStorage.setItem("wakaunduLoginSession", JSON.stringify(session));
  } catch (error) {
    console.error("Could not save login session:", error);
  }
}

/* CLEAR ALL LOGIN SESSIONS */

function clearLoginSession() {
  localStorage.removeItem("wakaunduLoginSession");
  sessionStorage.removeItem("wakaunduApiToken");

  currentRole = null;
  currentCustomer = null;
}

/* UPDATE RECEIVING DETAILS */
function updateReceivingDetails(customer) {
  document.getElementById("receiveAccountName").textContent =
    customer.name;

  document.getElementById("receiveAccountNumber").textContent =
    "Demo account number: " + customer.id;

  document.getElementById("receiveAccountPhone").textContent =
    "Registered phone: " + customer.phone;
}

/* WAKauNduPAY — SERVER-VERIFIED TRANSACTIONS AND HISTORY */

async function addTransaction(service, amount, details = {}) {
  const value = Number(amount);

  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error("Enter a valid whole KSh amount.");
  }

  if (currentRole !== "member" || !currentCustomer) {
    throw new Error("Please log in with an active member account.");
  }

  if (!sessionStorage.getItem("wakaunduApiToken")) {
    throw new Error("Your secure session has expired. Please log in again.");
  }

  const payload = {
    transactionType: String(service || "").trim(),
    amount: value,
    pin: String(details.pin || ""),
    recipientName: String(details.recipientName || "").trim(),
    recipientPhone: String(details.recipientPhone || "").trim(),
    destination: String(details.destination || "").trim(),
    source: String(details.source || "").trim(),
    network: String(details.network || "").trim(),
    billType: String(details.billType || "").trim(),
    accountReference: String(details.accountReference || "").trim(),
    country: String(details.country || "").trim(),
    chamaId: String(details.chamaId || "").trim(),
    contributionMemberId: String(details.contributionMemberId || "").trim()
  };

  if (!/^\d{4}$/.test(payload.pin)) {
    throw new Error("A valid four-digit transaction PIN is required.");
  }

  const action = payload.transactionType.toLowerCase();

  if (action.includes("send")) {
    if (!payload.recipientName || !payload.recipientPhone) {
      throw new Error("Enter the recipient's name and phone number.");
    }
  }

  if (action.includes("withdraw") && !payload.destination) {
    throw new Error("Enter the withdrawal destination.");
  }

  let endpoint = "/api/transactions";

  if (action.includes("deposit")) {
    endpoint = "/api/deposits/request";
    payload.channel = payload.source;
    delete payload.source;
  }

  const response = await apiRequest(endpoint, {
    method: "POST",
    body: JSON.stringify(payload)
  });

  if (!response || response.success !== true) {
    throw new Error(
      response?.message || "The server did not confirm this transaction."
    );
  }

  await refreshMemberWallet();
  await renderHistory();

  return response;
}

/* TRANSACTION HISTORY — CLOUDFLARE RECORDS ONLY */

async function renderHistory() {
  const list = document.getElementById("transactionList");
  if (!list) return;

  list.replaceChildren();

  if (!currentRole || !sessionStorage.getItem("wakaunduApiToken")) {
    list.textContent = "Please log in to view verified transaction history.";
    return;
  }

  list.textContent = "Loading verified transaction records...";

  try {
    const response = await apiRequest("/api/transactions", {
      method: "GET"
    });

    if (!response || response.success !== true) {
      throw new Error(
        response?.message || "Could not load server transaction records."
      );
    }

    const records = Array.isArray(response.transactions)
      ? response.transactions
      : Array.isArray(response.records)
        ? response.records
        : [];

    list.replaceChildren();

    if (records.length === 0) {
      list.textContent = "No server-recorded transactions are available.";
      return;
    }

    records.forEach(item => {
      const card = document.createElement("div");

      card.style.cssText =
        "background:#123f69;padding:14px;margin:10px 0;" +
        "border:1px solid #c69a36;border-radius:10px;";

      const type = item.transaction_type ||
        item.transactionType ||
        item.service ||
        "Transaction";

      const reference = item.reference || item.id || "Not available";

      const amountValue = Number(item.amount || 0);

      const senderName = item.sender_name ||
        item.senderName ||
        item.ownerName ||
        "Not recorded";

      const senderPhone = item.sender_phone ||
        item.senderPhone ||
        item.ownerPhone ||
        "";

      const recipientName = item.recipient_name ||
        item.recipientName ||
        "";

      const recipientPhone = item.recipient_phone ||
        item.recipientPhone ||
        "";

      const statusValue = item.status || "UNKNOWN";

      const dateValue = item.created_at ||
        item.createdAt ||
        item.date ||
        "";

      const heading = document.createElement("strong");
      heading.textContent = String(type).toUpperCase();

      const sender = document.createElement("p");
      sender.textContent =
        "FROM: " + senderName +
        (senderPhone ? " (" + senderPhone + ")" : "");

      const destination = document.createElement("p");
      destination.textContent =
        "TO: " +
        (recipientName || item.destination || item.destination_name ||
          "Not recorded") +
        (recipientPhone ? " (" + recipientPhone + ")" : "");

      const amount = document.createElement("p");
      amount.textContent =
        "AMOUNT: KSh " + amountValue.toLocaleString("en-KE");

      const ref = document.createElement("small");
      ref.textContent = "Reference: " + reference;

      const date = document.createElement("p");
      date.textContent = dateValue
        ? "Date: " + new Date(dateValue).toLocaleString("en-KE")
        : "Date: Not recorded";

      const status = document.createElement("p");
      status.textContent = "Status: " + statusValue;

      card.append(heading, sender, destination, amount, ref, date, status);
      list.appendChild(card);
    });

  } catch (error) {
    list.replaceChildren();

    const message = document.createElement("p");
    message.textContent =
      error.message || "Unable to retrieve server transaction history.";

    list.appendChild(message);
  }
}

/* CREATE MANAGING DIRECTOR DASHBOARD */
const mdDashboard = document.createElement("section");
mdDashboard.id = "md-dashboard";
mdDashboard.className = "panel";

mdDashboard.innerHTML = `
  <h2 style="color:#d6ad45;">🏢 MANAGING DIRECTOR DASHBOARD</h2>

<div id="mdIdentityCard"
     style="display:flex;align-items:center;gap:12px;
     background:linear-gradient(135deg,#123f69,#071b2e);
     border:1px solid #d6ad45;border-radius:12px;
     padding:10px;margin:5px 0 10px;">

    <div style="text-align:center;flex:0 0 92px;">
      <img id="mdProfilePhoto"
           alt="Managing Director profile photo"
           src=""
           style="width:76px;height:76px;border-radius:50%;
           object-fit:cover;border:2px solid #d6ad45;
           background:#123f69;display:block;margin:auto;">

      <label for="mdPhotoUpload"
             style="display:block;margin-top:6px;color:#d6ad45;
             font-size:11px;font-weight:bold;cursor:pointer;">
        📷 CHANGE PHOTO
      </label>

      <input id="mdPhotoUpload" type="file" accept="image/*"
             style="display:none;">
    </div>

    <div style="flex:1;min-width:0;">
      <h3 style="color:#d6ad45;margin:2px 0 5px;">
        MANAGING DIRECTOR
      </h3>

      <div id="mdLoggedInDisplay"
           style="font-size:12px;font-weight:bold;margin:4px 0;">
        Logged in as: Managing Director
      </div>

      <p style="font-size:11px;margin:4px 0;">
        Role: MANAGING DIRECTOR
      </p>
    </div>
  </div>

  <p>Welcome to WakaunduPay Global Operations.</p>

  <div class="balance">
    <h3>MANAGING DIRECTOR</h3>
    <p>Operational Management</p>
    <p>Reports to: CEO / Admin</p>
  </div>

  <h3>Operational Management</h3>

  <div class="grid">
    <button type="button" data-open="chama">👥 Chama Management</button>
    <button type="button" data-open="history">📋 Transaction Monitoring</button>
    <button type="button" data-open="international-banking">🏦 Banking Operations</button>
    <button type="button" data-open="customer-care">☎️ Customer Care</button>
  </div>

  <hr>

  <h3>Role Restrictions</h3>
  <ul>
    <li>Cannot change CEO credentials.</li>
    <li>Cannot appoint or remove administrators.</li>
    <li>Cannot override CEO-controlled settings.</li>
    <li>Operates under CEO oversight.</li>
  </ul>

  <button type="button" class="back" id="mdLogout">Logout</button>
`;

document.getElementById("ceo-dashboard")
.insertAdjacentElement("afterend", mdDashboard);

/* MOVE CEO AND MD IDENTITY CARDS INTO THE TOP HEADER */
const identityHeader = document.getElementById("identityHeaderContent");
const ceoIdentityCard = document.getElementById("ceoIdentityCard");
const mdIdentityCard = document.getElementById("mdIdentityCard");

if (identityHeader && ceoIdentityCard && mdIdentityCard) {
  identityHeader.appendChild(ceoIdentityCard);
  identityHeader.appendChild(mdIdentityCard);

  ceoIdentityCard.style.display = "none";
  mdIdentityCard.style.display = "none";
}

/* CEO AND MD PROFILE PHOTO HANDLER */

function setupManagementPhoto(imageId, inputId, storageKey) {
  const photo = document.getElementById(imageId);
  const upload = document.getElementById(inputId);

  if (!photo || !upload) {
    console.error("Photo elements not found:", imageId, inputId);
    return;
  }

  // Restore previously saved photo
  try {
    const savedPhoto = localStorage.getItem(storageKey);
    if (savedPhoto) photo.src = savedPhoto;
  } catch (error) {
    console.error("Could not restore photo:", error);
  }

  // Handle new photo upload
  upload.addEventListener("change", async function() {
    const file = this.files && this.files[0];
    if (!file) return;

    try {
      const photoData = await createProfilePhoto(file);
      if (!photoData) return;

      localStorage.setItem(storageKey, photoData);
      photo.src = photoData;

      alert("Profile photo saved successfully.");

    } catch (error) {
      alert(error.message || "Could not save profile photo.");
    }

    this.value = "";
  });
}

// Separate photo storage for each office
setupManagementPhoto(
  "ceoProfilePhoto",
  "ceoPhotoUpload",
  "wakaunduCEOProfilePhoto"
);

setupManagementPhoto(
  "mdProfilePhoto",
  "mdPhotoUpload",
  "wakaunduMDProfilePhoto"
);

/* CEO LOGOUT BUTTON */
const ceoLogout = document.createElement("button");
ceoLogout.type = "button";
ceoLogout.className = "back";
ceoLogout.id = "ceoLogout";
ceoLogout.textContent = "Logout";
document.getElementById("ceo-dashboard").appendChild(ceoLogout);

/* MEMBER LOGOUT BUTTON */
const memberLogout = document.createElement("button");
memberLogout.type = "button";
memberLogout.className = "back";
memberLogout.id = "memberLogout";
memberLogout.textContent = "Logout";
document.getElementById("memberDashboardContent").appendChild(memberLogout);

/* DISPLAY ROLE DASHBOARD */
function showRoleDashboard(dashboardId) {
  document.querySelectorAll(".panel").forEach(panel => {
    panel.style.display = "none";
  });

  document.getElementById("publicPortal").style.display = "none";
  document.getElementById("memberDashboardContent").style.display = "none";

  const dashboard = document.getElementById(dashboardId);
  if (dashboard) dashboard.style.display = "block";

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateLoggedInDisplay() {
  const headerDisplay = document.getElementById("loggedInDisplay");
  const ceoDisplay = document.getElementById("ceoLoggedInDisplay");
  const mdDisplay = document.getElementById("mdLoggedInDisplay");

  const ceoCard = document.getElementById("ceoIdentityCard");
  const mdCard = document.getElementById("mdIdentityCard");

  if (ceoDisplay) {
    ceoDisplay.textContent =
      currentRole === "ceo"
        ? "Logged in as: CEO / Administrator"
        : "Not logged in";
  }

  if (mdDisplay) {
    mdDisplay.textContent =
      currentRole === "md"
        ? "Logged in as: Managing Director"
        : "Not logged in";
  }

  if (ceoCard) {
    ceoCard.style.display =
      currentRole === "ceo" ? "flex" : "none";
  }

  if (mdCard) {
    mdCard.style.display =
      currentRole === "md" ? "flex" : "none";
  }

  if (!headerDisplay) return;

  headerDisplay.replaceChildren();

  if (currentRole !== "member" || !currentCustomer) {
    headerDisplay.style.display = "none";
    return;
  }

  const name = currentCustomer.name || "Member";
  const phone = currentCustomer.phone || "";
  const photoSrc = currentCustomer.profilePhoto || "";

  headerDisplay.style.cssText =
    "display:flex;align-items:center;justify-content:center;" +
    "gap:10px;background:#071b2e;color:#d6ad45;" +
    "padding:8px 12px;margin:0 auto;max-width:100%;" +
    "box-sizing:border-box;text-align:left;";

  const photo = document.createElement("img");
  photo.alt = "Logged-in member profile photo";
  photo.src = photoSrc ||
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><circle cx="30" cy="30" r="30" fill="#123f69"/><text x="30" y="39" text-anchor="middle" font-size="25" fill="#d6ad45">W</text></svg>'
    );

  photo.style.cssText =
    "width:44px;height:44px;min-width:44px;" +
    "border-radius:50%;object-fit:cover;" +
    "border:2px solid #c69a36;";

  const details = document.createElement("div");
  details.style.cssText =
    "min-width:0;overflow-wrap:anywhere;";

  const person = document.createElement("strong");
  person.textContent = name;

  const roleLine = document.createElement("small");
  roleLine.textContent = "MEMBER";
  roleLine.style.cssText =
    "display:block;color:#f3c64e;";

  details.append(person, roleLine);

  if (phone) {
    const phoneLine = document.createElement("small");
    phoneLine.textContent = "Phone: " + phone;
    phoneLine.style.display = "block";
    details.appendChild(phoneLine);
  }

  headerDisplay.append(photo, details);
}

/* CEO ADMIN LOGIN — BACKEND AUTHENTICATION */

const adminLoginForm = document.getElementById("adminLoginForm");

if (adminLoginForm) {
  adminLoginForm.addEventListener("submit", async function(event) {
    event.preventDefault();

    const username = document
      .getElementById("adminUsername")
      .value.trim();

    const password = document
      .getElementById("adminPassword")
      .value;

    const result = document.getElementById("adminLoginMessage");
    const submitButton = this.querySelector(
      'button[type="submit"]'
    );

    if (!username || !password) {
      result.textContent = "Enter your CEO username and password.";
      return;
    }

    if (submitButton) submitButton.disabled = true;

    result.textContent = "Verifying CEO credentials...";

    try {
      // Remove any previous login token before authentication.
      sessionStorage.removeItem("wakaunduApiToken");

      const data = await apiRequest("/api/staff/login", {
        method: "POST",
        body: JSON.stringify({
          role: "ceo",
          username: username,
          password: password
        })
      });

      // Verify the response before granting CEO access.
      if (
        !data.success ||
        !data.token ||
        !data.staff ||
        data.staff.role !== "ceo"
      ) {
        throw new Error(
          "The server did not return a valid CEO session."
        );
      }

      // Save the backend-issued authentication token.
      sessionStorage.setItem(
        "wakaunduApiToken",
        data.token
      );

      currentRole = "ceo";
      currentCustomer = null;

      saveLoginSession();
      updateLoggedInDisplay();

      this.reset();
      result.textContent = "";

      showRoleDashboard("ceo-dashboard");

      renderCEOPINResetRequests();

    } catch (error) {
      sessionStorage.removeItem("wakaunduApiToken");

      currentRole = null;
      currentCustomer = null;

      clearLoginSession();

      result.textContent =
        "CEO login failed: " + error.message;

    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });
}

/* MANAGING DIRECTOR LOGIN — BACKEND AUTHENTICATION */

const mdLoginForm = document.getElementById("mdLoginForm");

if (mdLoginForm) {
  mdLoginForm.addEventListener("submit", async function(event) {
    event.preventDefault();

    const username = document
      .getElementById("mdUsername")
      .value.trim();

    const password = document
      .getElementById("mdPassword")
      .value;

    const result = document.getElementById("mdLoginMessage");
    const submitButton = this.querySelector(
      'button[type="submit"]'
    );

    if (!username || !password) {
      result.textContent =
        "Enter your Managing Director username and password.";
      return;
    }

    if (submitButton) submitButton.disabled = true;

    result.textContent =
      "Verifying Managing Director credentials...";

    try {
      sessionStorage.removeItem("wakaunduApiToken");

      const data = await apiRequest("/api/staff/login", {
        method: "POST",
        body: JSON.stringify({
          role: "md",
          username: username,
          password: password
        })
      });

      if (
        !data.success ||
        !data.token ||
        !data.staff ||
        data.staff.role !== "md"
      ) {
        throw new Error(
          "The server did not return a valid MD session."
        );
      }

      sessionStorage.setItem(
        "wakaunduApiToken",
        data.token
      );

      currentRole = "md";
      currentCustomer = null;

      saveLoginSession();
      updateLoggedInDisplay();

      this.reset();
      result.textContent = "";

      showRoleDashboard("md-dashboard");

    } catch (error) {
      sessionStorage.removeItem("wakaunduApiToken");

      currentRole = null;
      currentCustomer = null;

      clearLoginSession();

      result.textContent =
        "Managing Director login failed: " + error.message;

    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });
}

/* LOGOUT FUNCTION — CEO, MD AND MEMBER */

function logoutUser() {
  // Clear authentication and saved session.
  clearLoginSession();

  transactionPINVerified = false;
  transactionPINAttempts = 0;
  transactionPINLocked = false;

  currentChamaGroup = null;
  currentChamaMember = null;

  // Hide all dashboards and service panels.
  document.querySelectorAll(".panel").forEach(panel => {
    panel.style.display = "none";
  });

  const memberDashboard =
    document.getElementById("memberDashboardContent");

  const publicPortal =
    document.getElementById("publicPortal");

  if (memberDashboard) {
    memberDashboard.style.display = "none";
  }

  if (publicPortal) {
    publicPortal.style.display = "block";
  }

  // Reset login forms safely.
  [
    "adminLoginForm",
    "mdLoginForm",
    "memberLoginForm"
  ].forEach(id => {
    const form = document.getElementById(id);
    if (form) form.reset();
  });

  updateLoggedInDisplay();

  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}

/* CONNECT ALL LOGOUT BUTTONS */

["ceoLogout", "mdLogout", "memberLogout"].forEach(id => {
  const button = document.getElementById(id);

  if (button) {
    button.addEventListener("click", logoutUser);
  } else {
    console.error("Logout button not found:", id);
  }
});

/* MEMBER LOGIN — BACKEND AUTHENTICATION */

const memberLoginForm = document.getElementById("memberLoginForm");

if (memberLoginForm) {
  memberLoginForm.addEventListener("submit", async function(event) {
    event.preventDefault();

    const rawPhone =
      document.getElementById("loginPhone").value.trim();

    const phone = rawPhone.replace(/[\s()-]/g, "");
    const pin = document.getElementById("loginPIN").value;
    const result =
      document.getElementById("memberLoginMessage");

    const submitButton =
      this.querySelector('button[type="submit"]');

    if (!phone || !/^\d{4}$/.test(pin)) {
      result.textContent =
        "Enter your registered phone number and 4-digit PIN.";
      return;
    }

    if (submitButton) submitButton.disabled = true;

    result.textContent = "Verifying member account...";

    try {
      sessionStorage.removeItem("wakaunduApiToken");

      const loginData = await apiRequest("/api/login", {
        method: "POST",
        body: JSON.stringify({ phone, pin })
      });

      if (!loginData.success || !loginData.token) {
        throw new Error(
          loginData.message || "Member authentication failed."
        );
      }

      sessionStorage.setItem(
        "wakaunduApiToken",
        loginData.token
      );

      const meData = await apiRequest("/api/me");
      const member = meData.member || meData.user || meData;

      if (!member.id && !member.member_id) {
        throw new Error("Member details were not returned.");
      }

      if (
        member.status &&
        String(member.status).toUpperCase() !== "ACTIVE"
      ) {
        throw new Error("Your member account is not active.");
      }

      currentCustomer = {
        id: member.id || member.member_id,
        name: member.full_name || member.name,
        phone: member.phone || phone,
        status: member.status || "ACTIVE",
        profilePhoto: ""
      };

      currentRole = "member";

      // Load the actual member wallet from Cloudflare D1.
      await refreshMemberWallet();

      saveLoginSession();

      document.querySelectorAll(".panel").forEach(panel => {
        panel.style.display = "none";
      });

      const publicPortal =
        document.getElementById("publicPortal");

      const dashboard =
        document.getElementById("memberDashboardContent");

      if (publicPortal) publicPortal.style.display = "none";
      if (dashboard) dashboard.style.display = "block";

      updateLoggedInDisplay();
      updateReceivingDetails(currentCustomer);
      renderBalance();
      renderHistory();

      result.textContent = "";
      this.reset();

    }
